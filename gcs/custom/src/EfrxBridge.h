#pragma once

#include <QtCore/QByteArray>
#include <QtCore/QList>
#include <QtCore/QObject>
#include <QtCore/QPointer>
#include <QtNetwork/QTcpServer>

#include "MAVLinkLib.h"

class QTcpSocket;
class Vehicle;

Q_DECLARE_LOGGING_CATEGORY(EfrxBridgeLog)

/// Serves the bundled EFRX Configurator at http://127.0.0.1:5761/ and bridges its WebSocket
/// (ws://127.0.0.1:5761/mavlink) to the active vehicle's link, so the configurator in the
/// remote's browser shares the SIYI datalink with EFRX GCS. Loopback only, engineer mode only.
class EfrxBridge : public QObject
{
    Q_OBJECT

public:
    static constexpr quint16 kPort = 5761;

    explicit EfrxBridge(QObject *parent = nullptr);
    ~EfrxBridge() override;

    bool start();
    void stop();
    bool isListening() const { return _server.isListening(); }
    QString url() const;

    /// Every MAVLink message EFRX GCS receives from a vehicle goes to the connected configurators
    void forward(Vehicle *vehicle, const mavlink_message_t &message);

private:
    struct Client {
        QPointer<QTcpSocket> socket;
        QByteArray buffer;
        bool upgraded = false;
    };

    void _newConnection();
    void _readyRead(QTcpSocket *socket);
    void _handleHttp(Client &client);
    void _handleFrames(Client &client);
    void _toVehicle(const QByteArray &bytes);
    void _drop(QTcpSocket *socket);
    static QByteArray _frame(const QByteArray &payload, quint8 opcode);

    QTcpServer _server;
    QList<Client> _clients;
    QByteArray _page;
};
