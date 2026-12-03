#include "EfrxSerialBridge.h"

#include "MAVLinkLib.h"
#include "QGCLoggingCategory.h"

#include <QtCore/QSocketNotifier>
#include <QtNetwork/QHostAddress>

#include <cerrno>
#include <cstring>
#include <fcntl.h>
#include <termios.h>
#include <unistd.h>

QGC_LOGGING_CATEGORY(EfrxSerialBridgeLog, "Custom.EfrxSerialBridge")

namespace {

// Internal datalink UART of the SIYI UniRC 7 Pro. Never add /dev/ttyHS0 (Bluetooth HCI UART).
const QStringList kDefaultCandidates = {
    QStringLiteral("/dev/ttyHS3"),
};

constexpr int kRetryMs = 2000;              // port missing or not openable yet
constexpr int kRejectRetryMs = 60 * 1000;   // port sends something that is not MAVLink
constexpr int kFramesToVerify = 3;          // CRC checked frames before the port is written to
constexpr qint64 kMaxBytesUnverified = 4096;

} // namespace

EfrxSerialBridge::EfrxSerialBridge(QObject *parent)
    : QObject(parent)
    , _candidates(kDefaultCandidates)
{
    _retryTimer.setSingleShot(true);
    (void) connect(&_retryTimer, &QTimer::timeout, this, &EfrxSerialBridge::_tryOpen);
}

EfrxSerialBridge::~EfrxSerialBridge()
{
    stop();
}

void EfrxSerialBridge::start(quint16 gcsPort)
{
    _gcsPort = gcsPort;

    if (!_udp) {
        _udp = new QUdpSocket(this);
        // Ephemeral local port. QGC's UDP link adds the sender of the first datagram as a target and replies to it.
        if (!_udp->bind(QHostAddress(QHostAddress::LocalHost), 0)) {
            qCWarning(EfrxSerialBridgeLog) << "UDP bind failed:" << _udp->errorString();
            delete _udp;
            _udp = nullptr;
            return;
        }
        (void) connect(_udp, &QUdpSocket::readyRead, this, &EfrxSerialBridge::_udpReadable);
    }

    _tryOpen();
}

void EfrxSerialBridge::stop()
{
    _retryTimer.stop();
    _close();
    if (_udp) {
        _udp->close();
        delete _udp;
        _udp = nullptr;
    }
}

void EfrxSerialBridge::_tryOpen()
{
    if (_fd >= 0) {
        return;
    }
    for (const QString &path : std::as_const(_candidates)) {
        if (_open(path)) {
            return;
        }
    }
    _retryTimer.start(kRetryMs);
}

bool EfrxSerialBridge::_open(const QString &path)
{
    if (::access(path.toLocal8Bit().constData(), F_OK) != 0) {
        return false;
    }

    const int fd = ::open(path.toLocal8Bit().constData(), O_RDWR | O_NOCTTY | O_NONBLOCK | O_CLOEXEC);
    if (fd < 0) {
        qCDebug(EfrxSerialBridgeLog) << "open" << path << "failed:" << strerror(errno);
        return false;
    }

    // Raw 8N1, no flow control. Keep the speed SIYI's service configured.
    termios tio {};
    if (tcgetattr(fd, &tio) != 0) {
        qCWarning(EfrxSerialBridgeLog) << "tcgetattr" << path << "failed:" << strerror(errno);
        (void) ::close(fd);
        return false;
    }
    const speed_t inSpeed = cfgetispeed(&tio);
    const speed_t outSpeed = cfgetospeed(&tio);
    cfmakeraw(&tio);
    (void) cfsetispeed(&tio, inSpeed);
    (void) cfsetospeed(&tio, outSpeed);
    tio.c_cflag |= (CLOCAL | CREAD);
    tio.c_cflag &= ~(CSTOPB | PARENB | CRTSCTS);
    tio.c_cflag = (tio.c_cflag & ~CSIZE) | CS8;
    tio.c_cc[VMIN] = 0;
    tio.c_cc[VTIME] = 0;
    if (tcsetattr(fd, TCSANOW, &tio) != 0) {
        qCWarning(EfrxSerialBridgeLog) << "tcsetattr" << path << "failed:" << strerror(errno);
        (void) ::close(fd);
        return false;
    }

    _fd = fd;
    _device = path;
    _verified = false;
    _validFrames = 0;
    _bytesChecked = 0;
    _rxMsg = {};
    _rxStatus = {};
    _frameMsg = {};
    _frameStatus = {};

    _notifier = new QSocketNotifier(static_cast<qintptr>(_fd), QSocketNotifier::Read, this);
    (void) connect(_notifier, &QSocketNotifier::activated, this, &EfrxSerialBridge::_serialReadable);

    qCInfo(EfrxSerialBridgeLog) << "Listening on" << path << "-> 127.0.0.1:" << _gcsPort;
    return true;
}

void EfrxSerialBridge::_close()
{
    if (_notifier) {
        _notifier->setEnabled(false);
        _notifier->deleteLater();
        _notifier = nullptr;
    }
    if (_fd >= 0) {
        (void) ::close(_fd);
        _fd = -1;
    }
    _device.clear();
    _verified = false;
}

void EfrxSerialBridge::_rejectPort()
{
    qCWarning(EfrxSerialBridgeLog) << _device << "is not carrying MAVLink, releasing it for" << (kRejectRetryMs / 1000) << "s."
                                   << "Is the remote's Data Link set to UART with the right Sky Baud Rate?";
    _close();
    _retryTimer.start(kRejectRetryMs);
}

void EfrxSerialBridge::_checkFrames(const char *data, qsizetype size)
{
    for (qsizetype i = 0; i < size; i++) {
        const uint8_t result = mavlink_frame_char_buffer(&_rxMsg, &_rxStatus, static_cast<uint8_t>(data[i]), &_frameMsg, &_frameStatus);
        if (result == MAVLINK_FRAMING_OK) {
            if (++_validFrames >= kFramesToVerify) {
                _verified = true;
                qCInfo(EfrxSerialBridgeLog) << "MAVLink seen on" << _device << "(system" << _frameMsg.sysid << "), uplink enabled";
                return;
            }
        }
    }
    _bytesChecked += size;
}

void EfrxSerialBridge::_serialReadable()
{
    char buffer[2048];

    while (_fd >= 0) {
        const ssize_t count = ::read(_fd, buffer, sizeof(buffer));
        if (count > 0) {
            if (!_verified) {
                _checkFrames(buffer, count);
                if (!_verified) {
                    if (_bytesChecked >= kMaxBytesUnverified) {
                        _rejectPort();
                    }
                    // Hold traffic back until the port is known to carry MAVLink
                    continue;
                }
            }
            if (_udp) {
                (void) _udp->writeDatagram(buffer, count, QHostAddress(QHostAddress::LocalHost), _gcsPort);
            }
            continue;
        }
        if (count == 0) {
            break;
        }
        if (errno == EINTR) {
            continue;
        }
        if ((errno == EAGAIN) || (errno == EWOULDBLOCK)) {
            break;
        }

        qCWarning(EfrxSerialBridgeLog) << "read" << _device << "failed:" << strerror(errno);
        _close();
        _retryTimer.start(kRetryMs);
        break;
    }
}

void EfrxSerialBridge::_udpReadable()
{
    while (_udp && _udp->hasPendingDatagrams()) {
        QByteArray datagram;
        datagram.resize(static_cast<qsizetype>(_udp->pendingDatagramSize()));
        const qint64 size = _udp->readDatagram(datagram.data(), datagram.size());

        // Never write to a port that has not shown MAVLink
        if ((size <= 0) || (_fd < 0) || !_verified) {
            continue;
        }

        const char *data = datagram.constData();
        qint64 remaining = size;
        while (remaining > 0) {
            const ssize_t written = ::write(_fd, data, static_cast<size_t>(remaining));
            if (written > 0) {
                data += written;
                remaining -= written;
                continue;
            }
            if ((written < 0) && (errno == EINTR)) {
                continue;
            }
            // EAGAIN: the radio uplink is saturated, drop the rest of this packet (QGC retries what matters)
            qCDebug(EfrxSerialBridgeLog) << "uplink dropped" << remaining << "bytes:" << strerror(errno);
            break;
        }
    }
}
