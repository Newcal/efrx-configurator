#include "EfrxPlugin.h"
#include "EfrxBridge.h"
#include "EfrxUpdater.h"

#include "QGCLoggingCategory.h"
#include "QGCPalette.h"
#include "AppSettings.h"
#include "VideoSettings.h"

#include <QtCore/QApplicationStatic>
#include <QtCore/QCryptographicHash>
#include <QtCore/QFile>
#include <QtCore/QHash>
#include <QtCore/QLocale>
#include <QtCore/QRegularExpression>
#include <QtCore/QCoreApplication>
#include <QtCore/QSettings>
#include <QtCore/QTimer>
#include <QtCore/QUrl>
#include <QtGui/QDesktopServices>
#include <QtQml/QQmlApplicationEngine>
#include <QtQml/QQmlComponent>
#include <QtQuick/QQuickItem>
#include <QtQuick/QQuickWindow>

#include "SettingsManager.h"

#if defined(Q_OS_ANDROID) && !defined(QGC_NO_SERIAL_LINK)
#include "LinkManager.h"
#include "SerialLink.h"
#endif

#ifdef Q_OS_ANDROID
#include <QtCore/QJniObject>
#include <sys/system_properties.h>
#endif

QGC_LOGGING_CATEGORY(EfrxLog, "Custom.EfrxPlugin")

Q_APPLICATION_STATIC(EfrxPlugin, _efrxPluginInstance);

namespace {

// SIYI UniRC 7 / 7 Pro: the datalink reaches the remote's Android on its built-in UART, a device node that QGC's
// POSIX serial backend opens (SIYI UniRC 7 SDK guide: /dev/ttyHS3 at 115200, model "Standard_94" or "Pro_94").
// When the remote is set to UDP the radio reports a UART/UDP conflict, so EFRX GCS uses the UART.
constexpr char kUniRcUartPort[] = "/dev/ttyHS3";
constexpr int kUniRcUartBaud = 115200;
constexpr char kUniRcLinkName[] = "SIYI UniRC datalink";

bool isSiyiUniRc7()
{
#ifdef Q_OS_ANDROID
    char model[PROP_VALUE_MAX] = {};
    if (__system_property_get("ro.product.model", model) <= 0) {
        return false;
    }
    const QString name = QString::fromLatin1(model);
    return (name == QLatin1String("Standard_94")) || (name == QLatin1String("Pro_94"));
#else
    return false;
#endif
}

/// Adds the UniRC datalink as a saved auto-connect serial link the first time, and connects it. Later starts
/// connect it through LinkManager like any saved auto-connect link.
void connectUniRcDatalink()
{
#if defined(Q_OS_ANDROID) && !defined(QGC_NO_SERIAL_LINK)
    LinkManager *const links = LinkManager::instance();
    if (links->containsConfiguration(QString::fromLatin1(kUniRcLinkName))) {
        return;
    }
    auto *const config = new SerialConfiguration(QString::fromLatin1(kUniRcLinkName));
    config->setPortName(QString::fromLatin1(kUniRcUartPort));
    config->setBaud(kUniRcUartBaud);
    config->setAutoConnect(true);
    SharedLinkConfigurationPtr shared = links->addConfiguration(config);
    links->saveLinkConfigurationList();
    if (shared) {
        shared->setAutoConnectStarted(true);
        (void) links->createConnectedLink(shared);
    }
    qCWarning(EfrxLog) << "Added the SIYI UniRC datalink:" << kUniRcUartPort << kUniRcUartBaud;
#endif
}

} // namespace

namespace {

constexpr const char *kSettingsGroup = "EFRX";
constexpr const char *kPinHashKey = "engineerPinHash";
constexpr int kFreeAttempts = 5;
constexpr qint64 kFirstLockoutMs = 60 * 1000;
constexpr qint64 kMaxLockoutMs = 15 * 60 * 1000;

// Tool pages loaded into the main window tool drawer. In customer mode they are
// replaced by the engineer PIN page.
const QStringList kProtectedPages = {
    QStringLiteral("/qml/QGroundControl/VehicleSetup/VehicleConfigView.qml"),
    QStringLiteral("/qml/QGroundControl/Controls/AppSettings.qml"),
    QStringLiteral("/qml/QGroundControl/AnalyzeView/AnalyzeView.qml"),
};

constexpr const char *kEngineerLockPage = "/Custom/qml/EFRX/EngineerLock.qml";

// EFRX theme, taken from the Elk Fish Robotics logo. Both QGC themes use the same
// dark palette so the app always looks the same on the remote.
void setColor(QGCPalette::PaletteColorInfo_t &colorInfo, const char *enabled, const char *disabled)
{
    for (const auto theme : {QGCPalette::Light, QGCPalette::Dark}) {
        colorInfo[theme][QGCPalette::ColorGroupEnabled] = QColor(enabled);
        colorInfo[theme][QGCPalette::ColorGroupDisabled] = QColor(disabled);
    }
}

} // namespace

/*===========================================================================*/

EfrxOptions::EfrxOptions(EfrxPlugin *plugin, QObject *parent)
    : QGCOptions(parent)
    , _plugin(plugin)
{
}

bool EfrxOptions::showFirmwareUpgrade() const
{
    return _plugin && _plugin->engineerUnlocked();
}

/*===========================================================================*/

EfrxPlugin::EfrxPlugin(QObject *parent)
    : QGCCorePlugin(parent)
    , _options(new EfrxOptions(this, this))
    , _bridge(new EfrxBridge(this))
    , _updater(new EfrxUpdater(this))
{
    _showAdvancedUI = false;
}

QGCCorePlugin *EfrxPlugin::instance()
{
    return _efrxPluginInstance();
}

bool EfrxPlugin::customerCanPlan() const
{
#ifdef EFRX_CUSTOMER_PLAN_VIEW
    return true;
#else
    return false;
#endif
}

bool EfrxPlugin::customerFlightControls() const
{
#ifdef EFRX_CUSTOMER_FLIGHT_CONTROLS
    return true;
#else
    return false;
#endif
}

QObject *EfrxPlugin::updater() const
{
    return _updater;
}

QString EfrxPlugin::configuratorUrl() const
{
    return _bridge->url();
}

bool EfrxPlugin::openConfigurator()
{
    if (!_engineerUnlocked || !_bridge->start()) {
        return false;
    }
    return QDesktopServices::openUrl(QUrl(_bridge->url()));
}

bool EfrxPlugin::mavlinkMessage(Vehicle *vehicle, LinkInterface *link, const mavlink_message_t &message)
{
    if (_bridge->isListening()) {
        _bridge->forward(vehicle, message);
    }
    return QGCCorePlugin::mavlinkMessage(vehicle, link, message);
}

int EfrxPlugin::lockoutSecondsRemaining() const
{
    if (_lockoutMs <= 0 || !_lockoutTimer.isValid()) {
        return 0;
    }
    const qint64 remainingMs = _lockoutMs - _lockoutTimer.elapsed();
    return remainingMs > 0 ? static_cast<int>((remainingMs + 999) / 1000) : 0;
}

QString EfrxPlugin::_hashPin(const QString &pin)
{
    const QByteArray salted = QByteArrayLiteral("efrx-gcs:") + pin.toUtf8();
    return QString::fromLatin1(QCryptographicHash::hash(salted, QCryptographicHash::Sha256).toHex());
}

bool EfrxPlugin::_pinIsValidFormat(const QString &pin)
{
    static const QRegularExpression digits(QStringLiteral("^[0-9]{4,12}$"));
    return digits.match(pin).hasMatch();
}

QString EfrxPlugin::_storedPinHash() const
{
    QSettings settings;
    settings.beginGroup(QString::fromLatin1(kSettingsGroup));
    const QString stored = settings.value(QString::fromLatin1(kPinHashKey)).toString();
    return stored.isEmpty() ? QStringLiteral(EFRX_DEFAULT_PIN_SHA256) : stored;
}

bool EfrxPlugin::unlock(const QString &pin)
{
    if (lockoutSecondsRemaining() > 0) {
        return false;
    }

    if (_hashPin(pin) == _storedPinHash()) {
        _failedAttempts = 0;
        _lockoutMs = 0;
        emit lockoutChanged();
        _setEngineerUnlocked(true);
        return true;
    }

    _failedAttempts++;
    if (_failedAttempts >= kFreeAttempts) {
        const int extraFailures = _failedAttempts - kFreeAttempts;
        _lockoutMs = qMin(kFirstLockoutMs << qMin(extraFailures, 10), kMaxLockoutMs);
        _lockoutTimer.start();
    }
    emit lockoutChanged();
    qCWarning(EfrxLog) << "Engineer PIN rejected, attempt" << _failedAttempts;
    return false;
}

void EfrxPlugin::lock()
{
    _setEngineerUnlocked(false);
}

QString EfrxPlugin::changePin(const QString &currentPin, const QString &newPin)
{
    if (!_engineerUnlocked) {
        return tr("Unlock engineer mode first.");
    }
    if (_hashPin(currentPin) != _storedPinHash()) {
        return tr("Current PIN is wrong.");
    }
    if (!_pinIsValidFormat(newPin)) {
        return tr("New PIN must be 4 to 12 digits.");
    }

    QSettings settings;
    settings.beginGroup(QString::fromLatin1(kSettingsGroup));
    settings.setValue(QString::fromLatin1(kPinHashKey), _hashPin(newPin));
    settings.sync();
    return QString();
}

void EfrxPlugin::_setEngineerUnlocked(bool unlocked)
{
    if (_engineerUnlocked == unlocked) {
        return;
    }
    _engineerUnlocked = unlocked;
    _showAdvancedUI = unlocked;
    // The configurator bridge only runs in engineer mode
    if (unlocked) {
        (void) _bridge->start();
    } else {
        _bridge->stop();
    }
    qCDebug(EfrxLog) << "Engineer mode" << (unlocked ? "unlocked" : "locked");
    emit engineerUnlockedChanged(unlocked);
    emit showAdvancedUIChanged(unlocked);
    emit _options->showFirmwareUpgradeChanged(unlocked);
}

bool EfrxPlugin::isProtectedPage(const QString &qrcPath) const
{
    return !_engineerUnlocked && kProtectedPages.contains(qrcPath);
}

QString EfrxPlugin::showAdvancedUIMessage() const
{
    return tr("Advanced options are only available in engineer mode.");
}

void EfrxPlugin::adjustSettingMetaData(const QString &settingsGroup, FactMetaData &metaData, bool &userVisible)
{
    QGCCorePlugin::adjustSettingMetaData(settingsGroup, metaData, userVisible);

    // Save logs, missions and photos in the app's own storage. Saving to the SD card makes QGC open Android's
    // "All files access" settings page over the app at the first start (Android 11+), which the SIYI remotes
    // show in Chinese and which left the app on a black screen.
    if ((settingsGroup == AppSettings::settingsGroup) && (metaData.name() == AppSettings::androidDontSaveToSDCardName)) {
        metaData.setRawDefaultValue(true);
    }

    // UniRC 7: the datalink is on the built-in UART, which QGC lists only with built-in serial ports on
    if ((settingsGroup == AppSettings::settingsGroup) && (metaData.name() == AppSettings::androidUsePosixSerialName) &&
        isSiyiUniRc7()) {
        metaData.setRawDefaultValue(true);
    }

    // SIYI air units and cameras serve RTSP at a fixed address, so video works out of the box.
    if (settingsGroup == QLatin1String(VideoSettings::settingsGroup)) {
        if (metaData.name() == QLatin1String(VideoSettings::videoSourceName)) {
            metaData.setRawDefaultValue(QString::fromLatin1(VideoSettings::videoSourceRTSP));
        } else if (metaData.name() == QLatin1String(VideoSettings::rtspUrlName)) {
            metaData.setRawDefaultValue(QStringLiteral(EFRX_DEFAULT_RTSP_URL));
        } else if (metaData.name() == QLatin1String(VideoSettings::videoBackendName)) {
            // Tested on the SIYI MK32 (3 Dec 2026): GStreamer decoded the SIYI camera stream at 1 to 6 fps, or
            // stalled ("no picture for 16 s"). Qt Multimedia with the hardware decoder runs it at full frame rate.
            metaData.setRawDefaultValue(static_cast<int>(VideoSettings::VideoBackendQtMultimedia));
        } else if (metaData.name() == QLatin1String(VideoSettings::forceVideoDecoderName)) {
            metaData.setRawDefaultValue(8);     // VideoDecoderOption::Hardware ("Force hardware decoder"; 2 is NVIDIA)
        } else if (metaData.name() == QLatin1String(VideoSettings::lowLatencyModeName)) {
            // Low latency drops every late RTP packet; over the SIYI radio that left grey, broken frames.
            metaData.setRawDefaultValue(false);
        }
    }
}

void EfrxPlugin::paletteOverride(const QString &colorName, QGCPalette::PaletteColorInfo_t &colorInfo)
{
    struct ColorPair {
        const char *enabled;
        const char *disabled;
    };
    static const QHash<QString, ColorPair> colors = {
        {QStringLiteral("window"),             {"#07080b", "#07080b"}},
        {QStringLiteral("windowTransparent"),  {"#cc07080b", "#cc07080b"}},
        {QStringLiteral("windowPanel"),        {"#0e1016", "#0e1016"}},
        {QStringLiteral("windowCard"),         {"#12151c", "#12151c"}},
        {QStringLiteral("windowInset"),        {"#0a0c10", "#14171e"}},
        {QStringLiteral("borderSubtle"),       {"#262b36", "#1b1f28"}},
        {QStringLiteral("textPrimary"),        {"#f2f4f7", "#5a6170"}},
        {QStringLiteral("textSecondary"),      {"#8b93a3", "#5a6170"}},
        {QStringLiteral("accent"),             {"#22e4f0", "#262b36"}},
        {QStringLiteral("accentSubtle"),       {"#0a2a2e", "#12151c"}},
        {QStringLiteral("accentText"),         {"#04121a", "#8b93a3"}},
        {QStringLiteral("errorText"),          {"#ff5c5c", "#ff5c5c"}},
        {QStringLiteral("warningText"),        {"#ffe814", "#c9b710"}},
        {QStringLiteral("successText"),        {"#3df06a", "#2bb34f"}},
        {QStringLiteral("brandPrimary"),       {"#0e1016", "#0e1016"}},
        {QStringLiteral("brandAccent"),        {"#ff2bd6", "#ff2bd6"}},
        {QStringLiteral("mapButtonHighlight"), {"#22e4f0", "#585858"}},
        {QStringLiteral("colorGreen"),         {"#3df06a", "#2bb34f"}},
        {QStringLiteral("colorYellow"),        {"#ffe814", "#c9b710"}},
        {QStringLiteral("colorRed"),           {"#ff3b3b", "#d93030"}},
        {QStringLiteral("colorBlue"),          {"#4d6bff", "#4d6bff"}},
        {QStringLiteral("toolbarBackground"),  {"#e60a0c10", "#e60a0c10"}},
        {QStringLiteral("toolStripHoverColor"),{"#0f3a3f", "#0f3a3f"}},
    };

    const auto it = colors.constFind(colorName);
    if (it != colors.constEnd()) {
        setColor(colorInfo, it->enabled, it->disabled);
    }
}

#ifdef Q_OS_ANDROID
// The app's own folder on shared storage (Android/data/<package>/files). Writable without any storage permission,
// and reachable over USB from a computer. Empty if Android doesn't give one.
static QString _appSpecificExternalDir()
{
    const QJniObject activity = QNativeInterface::QAndroidApplication::context();
    if (!activity.isValid()) {
        return QString();
    }
    const QJniObject dir = activity.callObjectMethod("getExternalFilesDir", "(Ljava/lang/String;)Ljava/io/File;", static_cast<jstring>(nullptr));
    if (!dir.isValid()) {
        return QString();
    }
    return dir.callObjectMethod("getAbsolutePath", "()Ljava/lang/String;").toString();
}
#endif

// QGC's "internal storage" on Android is the root of shared storage (/storage/emulated/0/<app>), which Android 11+
// only lets an app write with "All files access". Without it tlogs, log downloads, missions and photos fail to save
// ("Opening Flight Data file for writing failed"), e.g. after a reinstall. Point savePath at the app's own folder,
// which needs no permission. Runs every start, after SettingsManager has set its default.
void EfrxPlugin::_useAppSpecificStorage()
{
#ifdef Q_OS_ANDROID
    const QString dir = _appSpecificExternalDir();
    if (dir.isEmpty()) {
        qCWarning(EfrxLog) << "No app-specific external storage, keeping" << SettingsManager::instance()->appSettings()->savePath()->rawValue();
        return;
    }
    Fact *const savePath = SettingsManager::instance()->appSettings()->savePath();
    if (savePath->rawValue().toString() != dir) {
        qCDebug(EfrxLog) << "savePath" << savePath->rawValue() << "->" << dir;
        savePath->setRawValue(dir);
    }
#endif
}

QQmlApplicationEngine *EfrxPlugin::createQmlApplicationEngine(QObject *parent)
{
    _useAppSpecificStorage();
    _qmlEngine = QGCCorePlugin::createQmlApplicationEngine(parent);
    _urlInterceptor = new EfrxUrlInterceptor(this);
    _qmlEngine->addUrlInterceptor(_urlInterceptor);
    return _qmlEngine;
}

void EfrxPlugin::createRootWindow(QQmlApplicationEngine *qmlEngine)
{
    QGCCorePlugin::createRootWindow(qmlEngine);

    if (isSiyiUniRc7()) {
        // After the saved links have started, so that a saved UniRC link is not added twice
        QTimer::singleShot(1500, this, []() { connectUniRcDatalink(); });
    }

    // The update prompt sits over every view of the main window
    const QList<QObject *> roots = qmlEngine->rootObjects();
    QQuickWindow *window = roots.isEmpty() ? nullptr : qobject_cast<QQuickWindow *>(roots.first());
    if (!window) {
        qCWarning(EfrxLog) << "No main window for the update prompt";
        return;
    }
    QQmlComponent component(qmlEngine, QUrl(QStringLiteral("qrc:/Custom/qml/EFRX/UpdatePrompt.qml")));
    QObject *object = component.create(qmlEngine->rootContext());
    QQuickItem *item = qobject_cast<QQuickItem *>(object);
    if (!item) {
        qCWarning(EfrxLog) << "Update prompt failed to load:" << component.errorString();
        delete object;
        return;
    }
    item->setParent(window);
    item->setParentItem(window->contentItem());

    qCWarning(EfrxLog) << "EFRX GCS" << EFRX_GCS_VERSION << "build" << EFRX_BUILD_NUMBER << "main window ready";

    // CI smoke test: compile every EFRX QML file through the same URLs QGC uses, so a broken override shows
    // up in CI instead of on a remote. Desktop: EFRX_SMOKE_TEST=1 (exits with the result).
    // Android emulator: adb shell setprop debug.efrx.smoke 1 before starting the app (logs only).
    const bool smokeExit = qEnvironmentVariableIsSet("EFRX_SMOKE_TEST");
    bool smoke = smokeExit;
#ifdef Q_OS_ANDROID
    char prop[PROP_VALUE_MAX] = {};
    smoke = smoke || ((__system_property_get("debug.efrx.smoke", prop) > 0) && (prop[0] == '1'));
#endif
    if (smoke) {
        const QStringList urls = {
            QStringLiteral("qrc:/qml/QGroundControl/Toolbar/SelectViewDropdown.qml"),
            QStringLiteral("qrc:/Custom/qml/EFRX/EngineerLock.qml"),
            QStringLiteral("qrc:/Custom/qml/EFRX/UpdatePrompt.qml"),
            QStringLiteral("qrc:/qml/QGroundControl/FlyView/FlyViewWidgetLayer.qml"),
            QStringLiteral("qrc:/qml/QGroundControl/FlyView/FlyViewMap.qml"),
            QStringLiteral("qrc:/qml/QGroundControl/Toolbar/FlightModeIndicator.qml"),
            QStringLiteral("qrc:/qml/QGroundControl/Toolbar/MainStatusIndicator.qml"),
        };
        int failures = 0;
        for (const QString &url : urls) {
            const QUrl resolved = _urlInterceptor ? _urlInterceptor->intercept(QUrl(url), QQmlAbstractUrlInterceptor::QmlFile) : QUrl(url);
            QQmlComponent check(qmlEngine, QUrl(url));
            const bool ok = check.isReady();
            if (!ok) {
                failures++;
            }
            qCWarning(EfrxLog).noquote() << "EFRX_SMOKE" << (ok ? "OK" : "FAIL") << url << "->" << resolved.toString()
                                         << (ok ? QString() : check.errorString());
        }
        qCWarning(EfrxLog).noquote() << "EFRX_SMOKE engineer" << _engineerUnlocked << "build" << EFRX_BUILD_NUMBER
                                     << "language" << QLocale().name() << "result" << (failures ? "FAIL" : "PASS");
        if (smokeExit) {
            QCoreApplication::exit(failures ? 1 : 0);
        } else {
            // Leave the emulator test a clear view once What's new has been captured
            QTimer::singleShot(60 * 1000, _updater, [this]() { QMetaObject::invokeMethod(_updater, "closeWhatsNew"); });
        }
    }
}

void EfrxPlugin::destroyQmlApplicationEngine(QQmlApplicationEngine *qmlEngine)
{
    if (qmlEngine && (qmlEngine == _qmlEngine)) {
        qmlEngine->removeUrlInterceptor(_urlInterceptor);
        delete _urlInterceptor;
        _urlInterceptor = nullptr;
        _qmlEngine = nullptr;
    }

    QGCCorePlugin::destroyQmlApplicationEngine(qmlEngine);
}

/*===========================================================================*/

EfrxUrlInterceptor::EfrxUrlInterceptor(const EfrxPlugin *plugin)
    : QQmlAbstractUrlInterceptor()
    , _plugin(plugin)
{
}

QUrl EfrxUrlInterceptor::intercept(const QUrl &url, QQmlAbstractUrlInterceptor::DataType type)
{
    if ((type != QQmlAbstractUrlInterceptor::QmlFile) && (type != QQmlAbstractUrlInterceptor::UrlString)) {
        return url;
    }
    if (url.scheme() != QStringLiteral("qrc")) {
        return url;
    }

    const QString origPath = url.path();

    if (_plugin && _plugin->isProtectedPage(origPath)) {
        QUrl lockPage;
        lockPage.setScheme(QStringLiteral("qrc"));
        lockPage.setPath(QString::fromLatin1(kEngineerLockPage));
        return lockPage;
    }

    const QString overrideRes = QStringLiteral(":/Custom%1").arg(origPath);
    if (QFile::exists(overrideRes)) {
        QUrl result;
        result.setScheme(QStringLiteral("qrc"));
        result.setPath(overrideRes.mid(1));
        return result;
    }

    return url;
}
