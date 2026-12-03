// EFRX GCS pushed update prompt and What's new window, shown over every view.
// Also holds the fallback engineer access: tap the top right corner of the screen 7 times within 4 s.
import QtQuick
import QtQuick.Layouts
import QtQuick.Window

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

    QGCPalette { id: qgcPal; colorGroupEnabled: true }

    // Engineer access that does not depend on any QGC menu. The TapHandler only watches (passive grab),
    // so the toolbar under the corner keeps working.
    Item {
        id: engineerCorner
        anchors.top: parent.top
        anchors.right: parent.right
        width: ScreenTools.defaultFontPixelHeight * 4
        height: width

        property int taps: 0

        Timer {
            id: cornerReset
            interval: 4000
            onTriggered: engineerCorner.taps = 0
        }

        TapHandler {
            onTapped: {
                engineerCorner.taps++
                cornerReset.restart()
                if (engineerCorner.taps >= 7) {
                    engineerCorner.taps = 0
                    const win = root.Window.window
                    if (win && win.closeIndicatorDrawer) {
                        win.closeIndicatorDrawer()
                    }
                    if (win && win.showTool) {
                        win.showTool(qsTr("Engineer access"), "qrc:/Custom/qml/EFRX/EngineerLock.qml", "/res/QGCLogoWhite.svg")
                    }
                }
            }
        }
    }

    // Update prompt and What's new
    Item {
        anchors.fill: parent
        visible: root._prompt || root._whatsNew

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
                    text: qsTr("Version %1 is ready. You have version %2. Update now?").arg(root._updater ? root._updater.build : "").arg(root._updater ? root._updater.currentBuild : "")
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
}
