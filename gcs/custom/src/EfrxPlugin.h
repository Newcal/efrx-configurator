#pragma once

#include <QtCore/QElapsedTimer>
#include <QtQml/QQmlAbstractUrlInterceptor>

#include "QGCCorePlugin.h"
#include "QGCOptions.h"

class EfrxBridge;
class EfrxSerialBridge;
class EfrxUpdater;
class EfrxPlugin;
class QQmlApplicationEngine;

Q_DECLARE_LOGGING_CATEGORY(EfrxLog)

/// Customer mode options. Firmware upgrade is only reachable in engineer mode.
class EfrxOptions : public QGCOptions
{
    Q_OBJECT

public:
    explicit EfrxOptions(EfrxPlugin *plugin, QObject *parent = nullptr);

    bool showFirmwareUpgrade() const final;

private:
    EfrxPlugin *_plugin = nullptr;
};

/// EFRX GCS: QGroundControl for Elk Fish Robotics customers.
///
/// The app starts in customer mode: Fly view only, with Plan, Vehicle Configuration,
/// Analyze and Application Settings locked. Entering the engineer PIN unlocks the full
/// QGC UI until the app restarts or the engineer locks it again.
class EfrxPlugin : public QGCCorePlugin
{
    Q_OBJECT
    Q_PROPERTY(bool engineerUnlocked READ engineerUnlocked NOTIFY engineerUnlockedChanged)
    Q_PROPERTY(bool customerCanPlan READ customerCanPlan CONSTANT)
    Q_PROPERTY(bool customerFlightControls READ customerFlightControls CONSTANT)
    Q_PROPERTY(QString configuratorUrl READ configuratorUrl CONSTANT)
    Q_PROPERTY(QObject *updater READ updater CONSTANT)
    Q_PROPERTY(int lockoutSecondsRemaining READ lockoutSecondsRemaining NOTIFY lockoutChanged)

public:
    explicit EfrxPlugin(QObject *parent = nullptr);

    static QGCCorePlugin *instance();

    bool engineerUnlocked() const { return _engineerUnlocked; }
    bool customerCanPlan() const;
    /// False (default): customers get telemetry, video and map only, no vehicle commands
    bool customerFlightControls() const;
    QString configuratorUrl() const;
    QObject *updater() const;
    int lockoutSecondsRemaining() const;

    /// @return true and unlocks engineer mode if the PIN matches
    Q_INVOKABLE bool unlock(const QString &pin);
    Q_INVOKABLE void lock();
    /// Engineer mode only. Starts the local bridge and opens the bundled EFRX Configurator in the browser.
    Q_INVOKABLE bool openConfigurator();
    /// Engineer mode only. @return empty string on success, otherwise the reason it failed
    Q_INVOKABLE QString changePin(const QString &currentPin, const QString &newPin);

    /// True when a qrc QML page must not load in customer mode
    bool isProtectedPage(const QString &qrcPath) const;

    QGCOptions *options() final { return _options; }
    void adjustSettingMetaData(const QString &settingsGroup, FactMetaData &metaData, bool &userVisible) final;
    void paletteOverride(const QString &colorName, QGCPalette::PaletteColorInfo_t &colorInfo) final;
    QQmlApplicationEngine *createQmlApplicationEngine(QObject *parent) final;
    void destroyQmlApplicationEngine(QQmlApplicationEngine *qmlEngine) final;
    void createRootWindow(QQmlApplicationEngine *qmlEngine) final;
    QString showAdvancedUIMessage() const final;
    bool mavlinkMessage(Vehicle *vehicle, LinkInterface *link, const mavlink_message_t &message) final;

signals:
    void engineerUnlockedChanged(bool engineerUnlocked);
    void lockoutChanged();

private:
    void _setEngineerUnlocked(bool unlocked);
    void _useAppSpecificStorage();
    void _startSerialBridge();
    QString _storedPinHash() const;
    static QString _hashPin(const QString &pin);
    static bool _pinIsValidFormat(const QString &pin);

    EfrxOptions *_options = nullptr;
    EfrxBridge *_bridge = nullptr;
    EfrxUpdater *_updater = nullptr;
    EfrxSerialBridge *_serialBridge = nullptr;    ///< Android only: SIYI UniRC 7 built-in UART datalink
    QQmlApplicationEngine *_qmlEngine = nullptr;
    class EfrxUrlInterceptor *_urlInterceptor = nullptr;
    bool _engineerUnlocked = false;
    int _failedAttempts = 0;
    QElapsedTimer _lockoutTimer;
    qint64 _lockoutMs = 0;
};

/// Serves files under :/Custom as overrides of the matching qrc paths, and swaps the
/// protected tool pages for the engineer PIN page while the app is in customer mode.
class EfrxUrlInterceptor : public QQmlAbstractUrlInterceptor
{
public:
    explicit EfrxUrlInterceptor(const EfrxPlugin *plugin);

    QUrl intercept(const QUrl &url, QQmlAbstractUrlInterceptor::DataType type) final;

private:
    const EfrxPlugin *_plugin = nullptr;
};
