#include "EfrxUpdater.h"

#include "QGCLoggingCategory.h"

#include <QtCore/QCryptographicHash>
#include <QtCore/QDir>
#include <QtCore/QFile>
#include <QtCore/QFileInfo>
#include <QtCore/QJsonDocument>
#include <QtCore/QJsonObject>
#include <QtCore/QSettings>
#include <QtCore/QStandardPaths>
#include <QtCore/QUrl>
#include <QtGui/QDesktopServices>
#include <QtNetwork/QNetworkAccessManager>
#include <QtNetwork/QNetworkReply>
#include <QtNetwork/QNetworkRequest>

#ifdef Q_OS_ANDROID
#include <QtCore/QCoreApplication>
#include <QtCore/QJniEnvironment>
#include <QtCore/QJniObject>
#endif

QGC_LOGGING_CATEGORY(EfrxUpdaterLog, "Custom.EfrxUpdater")

namespace {

constexpr int kFirstCheckMs = 15 * 1000;
constexpr int kCheckEveryMs = 6 * 60 * 60 * 1000;
constexpr const char *kLastSeenKey = "EFRX/lastSeenBuild";

} // namespace

EfrxUpdater::EfrxUpdater(QObject *parent)
    : QObject(parent)
    , _nam(new QNetworkAccessManager(this))
{
    QFile release(QStringLiteral(":/efrx/release/release.json"));
    if (release.open(QIODevice::ReadOnly)) {
        const QJsonObject json = QJsonDocument::fromJson(release.readAll()).object();
        _releaseNotes = json.value(QStringLiteral("notes")).toString();
        _releaseDate = json.value(QStringLiteral("date")).toString();
    }
    // First start on a new build: show what changed, once
    QSettings settings;
    const int lastSeen = settings.value(QLatin1String(kLastSeenKey), 0).toInt();
    if ((EFRX_BUILD_NUMBER > 0) && (lastSeen < EFRX_BUILD_NUMBER) && !_releaseNotes.isEmpty()) {
        _whatsNewVisible = true;
    }

    _timer.setSingleShot(true);
    (void) connect(&_timer, &QTimer::timeout, this, [this]() {
        check();
        _timer.start(kCheckEveryMs);
    });
    if (QString::fromLatin1(EFRX_UPDATE_URL).isEmpty()) {
        qCDebug(EfrxUpdaterLog) << "Pushed updates disabled in this build";
        return;
    }
    // Give the vehicle link and video time to come up first
    _timer.start(kFirstCheckMs);
}

QString EfrxUpdater::currentVersion() const
{
    return QStringLiteral("%1 (build %2)").arg(QStringLiteral(EFRX_GCS_VERSION)).arg(EFRX_BUILD_NUMBER);
}

void EfrxUpdater::check()
{
    const QString url = QString::fromLatin1(EFRX_UPDATE_URL);
    if (url.isEmpty() || _download) {
        return;
    }
    QNetworkRequest request{QUrl(url)};
    request.setAttribute(QNetworkRequest::RedirectPolicyAttribute, QNetworkRequest::NoLessSafeRedirectPolicy);
    request.setAttribute(QNetworkRequest::CacheLoadControlAttribute, QNetworkRequest::AlwaysNetwork);
    request.setTransferTimeout(20000);
    QNetworkReply *reply = _nam->get(request);
    (void) connect(reply, &QNetworkReply::finished, this, [this, reply]() { _manifestDone(reply); });
}

void EfrxUpdater::_manifestDone(QNetworkReply *reply)
{
    reply->deleteLater();
    if (reply->error() != QNetworkReply::NoError) {
        // Offline in the field is normal: try again later
        qCDebug(EfrxUpdaterLog) << "Update check failed:" << reply->errorString();
        return;
    }
    const QJsonObject json = QJsonDocument::fromJson(reply->readAll()).object();
    const int build = json.value(QStringLiteral("build")).toInt();
    const QString apk = json.value(QStringLiteral("apk")).toString();
    if ((build <= EFRX_BUILD_NUMBER) || apk.isEmpty()) {
        return;
    }
    if (build == _build && _available) {
        return;
    }
    _build = build;
    _version = json.value(QStringLiteral("version")).toString();
    _notes = json.value(QStringLiteral("notes")).toString();
    _apkUrl = apk;
    _sha256 = json.value(QStringLiteral("sha256")).toString().toLower();
    _available = true;
    _declined = false;
    qCDebug(EfrxUpdaterLog) << "Update available:" << _version << "build" << _build;
    emit changed();
}

void EfrxUpdater::showWhatsNew()
{
    _whatsNewVisible = true;
    emit changed();
}

void EfrxUpdater::closeWhatsNew()
{
    _whatsNewVisible = false;
    QSettings().setValue(QLatin1String(kLastSeenKey), EFRX_BUILD_NUMBER);
    emit changed();
}

void EfrxUpdater::decline()
{
    _declined = true;
    emit changed();
}

void EfrxUpdater::_setStatus(const QString &status, int progress)
{
    _status = status;
    _progress = progress;
    emit changed();
}

void EfrxUpdater::accept()
{
    if (!_available || _download) {
        return;
    }
    QNetworkRequest request{QUrl(_apkUrl)};
    request.setAttribute(QNetworkRequest::RedirectPolicyAttribute, QNetworkRequest::NoLessSafeRedirectPolicy);
    _download = _nam->get(request);
    _setStatus(tr("Downloading"), 0);
    (void) connect(_download, &QNetworkReply::downloadProgress, this, [this](qint64 received, qint64 total) {
        if (total > 0) {
            _setStatus(tr("Downloading"), static_cast<int>((received * 100) / total));
        }
    });
    QNetworkReply *reply = _download;
    (void) connect(reply, &QNetworkReply::finished, this, [this, reply]() { _apkDone(reply); });
}

void EfrxUpdater::_apkDone(QNetworkReply *reply)
{
    reply->deleteLater();
    if (reply->error() != QNetworkReply::NoError) {
        _setStatus(tr("Download failed: %1").arg(reply->errorString()), -1);
        return;
    }
    const QByteArray apk = reply->readAll();
    const QString digest = QString::fromLatin1(QCryptographicHash::hash(apk, QCryptographicHash::Sha256).toHex());
    if (!_sha256.isEmpty() && (digest != _sha256)) {
        _setStatus(tr("The download is damaged (checksum mismatch). Try again."), -1);
        return;
    }
    // Files directory: covered by the app's FileProvider, so the installer can read it
    const QString dir = QStandardPaths::writableLocation(QStandardPaths::AppDataLocation);
    (void) QDir().mkpath(dir);
    const QString path = dir + QStringLiteral("/efrx-gcs-update.apk");
    QFile file(path);
    if (!file.open(QIODevice::WriteOnly | QIODevice::Truncate) || (file.write(apk) != apk.size())) {
        _setStatus(tr("Could not save the update: %1").arg(file.errorString()), -1);
        return;
    }
    file.close();
    _install(path);
}

void EfrxUpdater::_install(const QString &path)
{
#ifdef Q_OS_ANDROID
    const QJniObject context = QNativeInterface::QAndroidApplication::context();
    const QJniObject result = QJniObject::callStaticObjectMethod(
        "au/com/elkfishrobotics/efrxgcs/EfrxInstaller", "install",
        "(Landroid/content/Context;Ljava/lang/String;)Ljava/lang/String;",
        context.object(), QJniObject::fromString(path).object<jstring>());
    QJniEnvironment env;
    // A missing class or a Java exception leaves the result invalid; log it so logcat says which
    const bool javaFailed = env.checkAndClearExceptions(QJniEnvironment::OutputMode::Verbose);
    const QString outcome = result.isValid() ? result.toString() : (javaFailed ? QStringLiteral("Java error") : QStringLiteral("error"));
    if (outcome == QLatin1String("permission")) {
        _setStatus(tr("Allow EFRX-GCS to install apps in the screen that opened, come back and tap Update again."), -1);
    } else if (!outcome.isEmpty()) {
        _setStatus(tr("Could not open the installer (%1).").arg(outcome), -1);
    } else {
        _setStatus(tr("Follow the Android installer. The app restarts on the new version."), 100);
    }
#else
    _setStatus(tr("Downloaded to %1").arg(path), 100);
    (void) QDesktopServices::openUrl(QUrl::fromLocalFile(QFileInfo(path).absolutePath()));
#endif
}
