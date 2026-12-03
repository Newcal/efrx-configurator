#pragma once

#include <QtCore/QElapsedTimer>
#include <QtCore/QObject>
#include <QtCore/QStringList>
#include <QtCore/QTimer>
#include <QtNetwork/QUdpSocket>

#include "MAVLinkMessageType.h"

class QSocketNotifier;

/// Telemetry over the SIYI remote's built-in UART (Android only).
///
/// SIYI UniRC 7 / 7 Pro remotes set to Datalink "UART" deliver the flight controller's MAVLink on an internal serial
/// port of the Android board (/dev/ttyHS3 on the UniRC 7 Pro, firmware V1.0.3, checked 3 Dec 2026). QGC on Android
/// only lists USB serial devices, so it can't open that port. This bridge passes the bytes both ways between the port
/// and QGC's UDP autoconnect port on 127.0.0.1, so the stock UDP autoconnect link picks the vehicle up:
///
///     FC -> air unit -> remote -> /dev/ttyHS3 -> bridge -> 127.0.0.1:14550 -> QGC
///     QGC -> 127.0.0.1:<bridge port> -> bridge -> /dev/ttyHS3 -> remote -> air unit -> FC
///
/// Safety: nothing is written to the port until valid MAVLink frames (CRC checked) have been read from it, so a
/// remote where the port is something else is never written to. A port that sends bytes that are not MAVLink is
/// released and tried again later. /dev/ttyHS0 is the Bluetooth UART on the UniRC 7 Pro and is never opened.
/// The port keeps the baud rate SIYI's service set on it (Sky Baud Rate in the remote's Data Link settings).
class EfrxSerialBridge : public QObject
{
    Q_OBJECT

public:
    explicit EfrxSerialBridge(QObject *parent = nullptr);
    ~EfrxSerialBridge() override;

    /// @param gcsPort QGC's UDP autoconnect listen port
    void start(quint16 gcsPort);
    void stop();

    bool isOpen() const { return _fd >= 0; }
    bool mavlinkSeen() const { return _verified; }
    QString device() const { return _device; }

private slots:
    void _tryOpen();
    void _serialReadable();
    void _udpReadable();

private:
    bool _open(const QString &path);
    void _close();
    void _checkFrames(const char *data, qsizetype size);
    void _rejectPort();

    QStringList _candidates;
    quint16 _gcsPort = 14550;
    int _fd = -1;
    QString _device;
    QSocketNotifier *_notifier = nullptr;
    QUdpSocket *_udp = nullptr;
    QTimer _retryTimer;

    // MAVLink check before any write to the port
    bool _verified = false;
    int _validFrames = 0;
    qint64 _bytesChecked = 0;
    mavlink_message_t _rxMsg {};
    mavlink_status_t _rxStatus {};
    mavlink_message_t _frameMsg {};
    mavlink_status_t _frameStatus {};
};
