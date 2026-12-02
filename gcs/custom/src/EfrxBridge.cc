#include "EfrxBridge.h"

#include "LinkInterface.h"
#include "MultiVehicleManager.h"
#include "QGCLoggingCategory.h"
#include "Vehicle.h"
#include "VehicleLinkManager.h"

#include <QtCore/QCryptographicHash>
#include <QtCore/QFile>
#include <QtNetwork/QHostAddress>
#include <QtNetwork/QTcpSocket>

QGC_LOGGING_CATEGORY(EfrxBridgeLog, "Custom.EfrxBridge")

namespace {

constexpr const char *kPagePath = ":/efrx/configurator/index.html";
constexpr const char *kWsGuid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
constexpr int kMaxHttpHeader = 16 * 1024;
constexpr qint64 kMaxPendingBytes = 4 * 1024 * 1024;

QByteArray headerValue(const QByteArray &request, const QByteArray &name)
{
    const QList<QByteArray> lines = request.split('\n');
    for (const QByteArray &rawLine : lines) {
        const QByteArray line = rawLine.trimmed();
        const int colon = line.indexOf(':');
        if ((colon > 0) && (line.left(colon).trimmed().toLower() == name)) {
            return line.mid(colon + 1).trimmed();
        }
    }
    return QByteArray();
}

} // namespace

EfrxBridge::EfrxBridge(QObject *parent)
    : QObject(parent)
{
    QFile page(QString::fromLatin1(kPagePath));
    if (page.open(QIODevice::ReadOnly)) {
        _page = page.readAll();
    } else {
        qCWarning(EfrxBridgeLog) << "Configurator page missing from resources";
    }
    (void) connect(&_server, &QTcpServer::newConnection, this, &EfrxBridge::_newConnection);
}

EfrxBridge::~EfrxBridge()
{
    stop();
}

bool EfrxBridge::start()
{
    if (_server.isListening()) {
        return true;
    }
    if (!_server.listen(QHostAddress::LocalHost, kPort)) {
        qCWarning(EfrxBridgeLog) << "Cannot listen on port" << kPort << _server.errorString();
        return false;
    }
    qCDebug(EfrxBridgeLog) << "Listening on" << url();
    return true;
}

void EfrxBridge::stop()
{
    _server.close();
    const QList<Client> clients = _clients;
    _clients.clear();
    for (const Client &client : clients) {
        if (client.socket) {
            client.socket->disconnect(this);
            client.socket->abort();
            client.socket->deleteLater();
        }
    }
}

QString EfrxBridge::url() const
{
    return QStringLiteral("http://127.0.0.1:%1/").arg(kPort);
}

void EfrxBridge::_newConnection()
{
    while (QTcpSocket *socket = _server.nextPendingConnection()) {
        Client client;
        client.socket = socket;
        _clients.append(client);
        (void) connect(socket, &QTcpSocket::readyRead, this, [this, socket]() { _readyRead(socket); });
        // Queued: a socket can disconnect while _readyRead is still working on its client entry
        (void) connect(socket, &QTcpSocket::disconnected, this, [this, socket]() { _drop(socket); }, Qt::QueuedConnection);
    }
}

void EfrxBridge::_drop(QTcpSocket *socket)
{
    for (qsizetype i = 0; i < _clients.size(); i++) {
        if (_clients[i].socket == socket) {
            _clients.removeAt(i);
            break;
        }
    }
    socket->deleteLater();
}

void EfrxBridge::_readyRead(QTcpSocket *socket)
{
    for (Client &client : _clients) {
        if (client.socket != socket) {
            continue;
        }
        client.buffer.append(socket->readAll());
        if (client.upgraded) {
            _handleFrames(client);
        } else {
            _handleHttp(client);
        }
        return;
    }
}

void EfrxBridge::_handleHttp(Client &client)
{
    const qsizetype end = client.buffer.indexOf("\r\n\r\n");
    if (end < 0) {
        if (client.buffer.size() > kMaxHttpHeader) {
            client.socket->abort();
        }
        return;
    }
    const QByteArray request = client.buffer.left(end);
    client.buffer.remove(0, end + 4);
    const QList<QByteArray> requestLine = request.left(request.indexOf('\r')).split(' ');
    const QByteArray path = (requestLine.size() >= 2) ? requestLine[1] : QByteArray();

    const QByteArray key = headerValue(request, "sec-websocket-key");
    if ((path == "/mavlink") && !key.isEmpty()) {
        const QByteArray accept = QCryptographicHash::hash(key + kWsGuid, QCryptographicHash::Sha1).toBase64();
        client.socket->write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n");
        client.upgraded = true;
        qCDebug(EfrxBridgeLog) << "Configurator connected";
        if (!client.buffer.isEmpty()) {
            _handleFrames(client);
        }
        return;
    }

    if ((path == "/") || path.startsWith("/index.html") || path.startsWith("/?") || path.startsWith("/#")) {
        client.socket->write("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: "
                             + QByteArray::number(_page.size()) + "\r\nConnection: close\r\n\r\n");
        client.socket->write(_page);
    } else {
        client.socket->write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    }
    client.socket->disconnectFromHost();
}

void EfrxBridge::_handleFrames(Client &client)
{
    QByteArray &buf = client.buffer;
    while (buf.size() >= 2) {
        const quint8 b0 = static_cast<quint8>(buf[0]);
        const quint8 b1 = static_cast<quint8>(buf[1]);
        const quint8 opcode = b0 & 0x0F;
        const bool masked = (b1 & 0x80) != 0;
        quint64 length = b1 & 0x7F;
        qsizetype offset = 2;
        if (length == 126) {
            if (buf.size() < 4) {
                return;
            }
            length = (static_cast<quint8>(buf[2]) << 8) | static_cast<quint8>(buf[3]);
            offset = 4;
        } else if (length == 127) {
            if (buf.size() < 10) {
                return;
            }
            length = 0;
            for (int i = 0; i < 8; i++) {
                length = (length << 8) | static_cast<quint8>(buf[2 + i]);
            }
            offset = 10;
        }
        if (length > static_cast<quint64>(kMaxPendingBytes)) {
            client.socket->abort();
            return;
        }
        const qsizetype need = offset + (masked ? 4 : 0) + static_cast<qsizetype>(length);
        if (buf.size() < need) {
            return;
        }
        QByteArray payload = buf.mid(need - static_cast<qsizetype>(length), static_cast<qsizetype>(length));
        if (masked) {
            const QByteArray mask = buf.mid(offset, 4);
            for (qsizetype i = 0; i < payload.size(); i++) {
                payload[i] = static_cast<char>(payload[i] ^ mask[i & 3]);
            }
        }
        buf.remove(0, need);

        switch (opcode) {
        case 0x0:
        case 0x2:
            _toVehicle(payload);
            break;
        case 0x8:
            client.socket->write(_frame(QByteArray(), 0x8));
            client.socket->disconnectFromHost();
            return;
        case 0x9:
            client.socket->write(_frame(payload, 0xA));
            break;
        default:
            break;
        }
    }
}

void EfrxBridge::_toVehicle(const QByteArray &bytes)
{
    Vehicle *vehicle = MultiVehicleManager::instance()->activeVehicle();
    if (!vehicle) {
        return;
    }
    const SharedLinkInterfacePtr link = vehicle->vehicleLinkManager()->primaryLink().lock();
    if (link) {
        link->writeBytesThreadSafe(bytes.constData(), static_cast<int>(bytes.size()));
    }
}

void EfrxBridge::forward(Vehicle *vehicle, const mavlink_message_t &message)
{
    if (_clients.isEmpty() || !vehicle || (vehicle != MultiVehicleManager::instance()->activeVehicle())) {
        return;
    }
    uint8_t buffer[MAVLINK_MAX_PACKET_LEN];
    const int len = mavlink_msg_to_send_buffer(buffer, &message);
    const QByteArray frame = _frame(QByteArray(reinterpret_cast<const char *>(buffer), len), 0x2);
    for (const Client &client : _clients) {
        // A slow browser must not hold memory forever: skip it until it catches up
        if (client.upgraded && client.socket && (client.socket->bytesToWrite() < kMaxPendingBytes)) {
            client.socket->write(frame);
        }
    }
}

QByteArray EfrxBridge::_frame(const QByteArray &payload, quint8 opcode)
{
    QByteArray out;
    out.append(static_cast<char>(0x80 | opcode));
    const qsizetype n = payload.size();
    if (n < 126) {
        out.append(static_cast<char>(n));
    } else if (n < 65536) {
        out.append(static_cast<char>(126));
        out.append(static_cast<char>((n >> 8) & 0xFF));
        out.append(static_cast<char>(n & 0xFF));
    } else {
        out.append(static_cast<char>(127));
        for (int i = 7; i >= 0; i--) {
            out.append(static_cast<char>((static_cast<quint64>(n) >> (8 * i)) & 0xFF));
        }
    }
    out.append(payload);
    return out;
}
