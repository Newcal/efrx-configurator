#pragma once

#include <QtCore/QObject>
#include <QtCore/QPointer>
#include <QtCore/QTimer>

class QNetworkAccessManager;
class QNetworkReply;

Q_DECLARE_LOGGING_CATEGORY(EfrxUpdaterLog)

/// Pushed updates for EFRX GCS: checks the latest GitHub release of the EFRX repo (efrx-gcs.json),
/// and when it has a newer build asks the user, downloads the APK, checks its SHA-256 and opens
/// Android's installer. Customers see it too; nothing installs without a Yes.
class EfrxUpdater : public QObject
{
    Q_OBJECT
    Q_PROPERTY(bool available READ available NOTIFY changed)
    Q_PROPERTY(QString version READ version NOTIFY changed)
    Q_PROPERTY(int build READ build NOTIFY changed)
    Q_PROPERTY(int currentBuild READ currentBuild CONSTANT)
    Q_PROPERTY(QString notes READ notes NOTIFY changed)
    Q_PROPERTY(QString currentVersion READ currentVersion CONSTANT)
    Q_PROPERTY(int progress READ progress NOTIFY changed)
    Q_PROPERTY(QString status READ status NOTIFY changed)
    Q_PROPERTY(QString releaseNotes READ releaseNotes CONSTANT)
    Q_PROPERTY(QString releaseDate READ releaseDate CONSTANT)
    Q_PROPERTY(bool whatsNewVisible READ whatsNewVisible NOTIFY changed)

public:
    explicit EfrxUpdater(QObject *parent = nullptr);

    bool available() const { return _available && !_declined; }
    QString version() const { return _version; }
    QString notes() const { return _notes; }
    QString currentVersion() const;
    int build() const { return _build; }
    int currentBuild() const { return EFRX_BUILD_NUMBER; }
    /// -1 idle, 0 to 100 while downloading
    int progress() const { return _progress; }
    QString status() const { return _status; }
    /// Notes of the installed build, from release.json bundled by the workflow
    QString releaseNotes() const { return _releaseNotes; }
    QString releaseDate() const { return _releaseDate; }
    /// True once after an update installs: the "What's new" window
    bool whatsNewVisible() const { return _whatsNewVisible; }

    Q_INVOKABLE void showWhatsNew();
    Q_INVOKABLE void closeWhatsNew();

    Q_INVOKABLE void check();
    Q_INVOKABLE void accept();
    /// Not now: asks again at the next start of the app
    Q_INVOKABLE void decline();

signals:
    void changed();

private:
    void _manifestDone(QNetworkReply *reply);
    void _apkDone(QNetworkReply *reply);
    void _install(const QString &path);
    void _setStatus(const QString &status, int progress);

    QNetworkAccessManager *_nam = nullptr;
    QTimer _timer;
    QPointer<QNetworkReply> _download;
    bool _available = false;
    bool _declined = false;
    int _build = 0;
    int _progress = -1;
    QString _version;
    QString _notes;
    QString _apkUrl;
    QString _sha256;
    QString _status;
    QString _releaseNotes;
    QString _releaseDate;
    bool _whatsNewVisible = false;
};
