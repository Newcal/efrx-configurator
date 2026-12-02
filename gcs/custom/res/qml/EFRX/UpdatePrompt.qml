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

    property bool _prompt: _updater && (_updater.available || _updater.status !== "")
    property bool _whatsNew: _updater && _updater.whatsNewVisible && !_prompt

    visible: _prompt || _whatsNew

    QGCPalette { id: qgcPal; colorGroupEnabled: true }

    Rectangle {
        anchors.fill: parent
        color: "#99000000"
        MouseArea { anchors.fill: parent }
    }

    // What's new: once after an update, or from the menu
    Rectangle {
        visible: root._whatsNew
        anchors.centerIn: parent
        width: Math.min(parent.width - ScreenTools.defaultFontPixelWidth * 4, ScreenTools.defaultFontPixelWidth * 64)
        height: Math.min(parent.height - ScreenTools.defaultFontPixelHeight * 4, newColumn.implicitHeight + ScreenTools.defaultFontPixelHeight * 2)
        radius: ScreenTools.defaultFontPixelHeight / 2
        color: qgcPal.windowPanel
        border.color: qgcPal.accent
        border.width: 1

        ColumnLayout {
            id: newColumn
            anchors.fill: parent
            anchors.margins: ScreenTools.defaultFontPixelHeight
            spacing: ScreenTools.defaultFontPixelHeight / 2

            QGCLabel {
                text: qsTr("What's new in EFRX GCS")
                font.pointSize: ScreenTools.largeFontPointSize
                font.bold: true
            }
            QGCLabel {
                text: root._updater ? (root._updater.currentVersion + (root._updater.releaseDate !== "" ? "  ·  " + root._updater.releaseDate : "")) : ""
                color: qgcPal.textSecondary
            }
            QGCFlickable {
                Layout.fillWidth: true
                Layout.fillHeight: true
                Layout.preferredHeight: notesLabel.implicitHeight
                contentHeight: notesLabel.implicitHeight
                clip: true
                QGCLabel {
                    id: notesLabel
                    width: parent.width
                    wrapMode: Text.WordWrap
                    textFormat: Text.PlainText
                    text: root._updater ? root._updater.releaseNotes : ""
                }
            }
            QGCButton {
                Layout.alignment: Qt.AlignRight
                text: qsTr("OK")
                primary: true
                onClicked: root._updater.closeWhatsNew()
            }
        }
    }

    Rectangle {
        visible: root._prompt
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
                visible: notesText.text !== ""
                text: qsTr("What's new")
                font.bold: true
            }
            QGCLabel {
                id: notesText
                Layout.fillWidth: true
                Layout.maximumHeight: ScreenTools.defaultFontPixelHeight * 12
                wrapMode: Text.WordWrap
                elide: Text.ElideRight
                textFormat: Text.PlainText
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
