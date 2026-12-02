// EFRX GCS pushed update prompt, shown over every view when a newer build is published.
import QtQuick
import QtQuick.Layouts

import QGroundControl
import QGroundControl.Controls

Item {
    id: root
    anchors.fill: parent
    z: 100000

    property var _updater: QGroundControl.corePlugin.updater
    property bool _busy: _updater && _updater.progress >= 0 && _updater.progress < 100

    visible: _updater && (_updater.available || _updater.status !== "")

    QGCPalette { id: qgcPal; colorGroupEnabled: true }

    Rectangle {
        anchors.fill: parent
        color: "#99000000"
        MouseArea { anchors.fill: parent }
    }

    Rectangle {
        anchors.centerIn: parent
        width: Math.min(parent.width - ScreenTools.defaultFontPixelWidth * 4, ScreenTools.defaultFontPixelWidth * 60)
        height: column.implicitHeight + ScreenTools.defaultFontPixelHeight * 2
        radius: ScreenTools.defaultFontPixelHeight / 2
        color: qgcPal.windowPanel
        border.color: qgcPal.accent
        border.width: 1

        ColumnLayout {
            id: column
            anchors.fill: parent
            anchors.margins: ScreenTools.defaultFontPixelHeight
            spacing: ScreenTools.defaultFontPixelHeight / 2

            QGCLabel {
                text: qsTr("EFRX GCS update available")
                font.pointSize: ScreenTools.largeFontPointSize
                font.bold: true
            }
            QGCLabel {
                Layout.fillWidth: true
                wrapMode: Text.WordWrap
                text: qsTr("Version %1 is ready. You have %2. Update now?").arg(root._updater ? root._updater.version : "").arg(root._updater ? root._updater.currentVersion : "")
            }
            QGCLabel {
                Layout.fillWidth: true
                wrapMode: Text.WordWrap
                visible: text !== ""
                text: root._updater ? root._updater.notes : ""
                color: qgcPal.textSecondary
            }
            QGCLabel {
                Layout.fillWidth: true
                wrapMode: Text.WordWrap
                visible: text !== ""
                text: root._updater ? (root._updater.status + (root._busy ? " " + root._updater.progress + " %" : "")) : ""
                color: qgcPal.accent
            }
            QGCLabel {
                Layout.fillWidth: true
                wrapMode: Text.WordWrap
                visible: QGroundControl.multiVehicleManager.activeVehicle && QGroundControl.multiVehicleManager.activeVehicle.armed
                text: qsTr("The aircraft is armed. Update after landing.")
                color: qgcPal.warningText
            }
            RowLayout {
                Layout.alignment: Qt.AlignRight
                spacing: ScreenTools.defaultFontPixelWidth

                QGCButton {
                    text: qsTr("Not now")
                    enabled: !root._busy
                    onClicked: root._updater.decline()
                }
                QGCButton {
                    text: qsTr("Update")
                    primary: true
                    enabled: !root._busy && !(QGroundControl.multiVehicleManager.activeVehicle && QGroundControl.multiVehicleManager.activeVehicle.armed)
                    onClicked: root._updater.accept()
                }
            }
        }
    }
}
