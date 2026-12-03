// EFRX override of src/Toolbar/SelectViewDropdown.qml.
// Customer mode: Fly (and Plan if enabled), RTK corrections and What's new only. Tap the version text 5 times (or long press) for engineer access.
// Engineer mode: full QGC menu plus Lock and Engineer PIN.
// When updating QGC, diff this file against the upstream copy and carry the EFRX changes over.
import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

import QGroundControl
import QGroundControl.Controls

ToolIndicatorPage {
    id: root

    property real _toolButtonHeight: ScreenTools.defaultFontPixelHeight * 3
    property var  _corePlugin:       QGroundControl.corePlugin
    property bool _engineer:         _corePlugin.engineerUnlocked === true

    function _showEngineerPage() {
        mainWindow.closeIndicatorDrawer()
        mainWindow.showTool(qsTr("Engineer access"), "qrc:/Custom/qml/EFRX/EngineerLock.qml", "/res/QGCLogoWhite.svg")
    }

    contentComponent: Component {
        GridLayout {
            columns: 2
            columnSpacing: ScreenTools.defaultFontPixelWidth
            rowSpacing: columnSpacing

            SubMenuButton {
                objectName: "toolbar_viewFly"
                implicitHeight: root._toolButtonHeight
                Layout.fillWidth: true
                text: qsTr("Fly")
                imageResource: "/res/FlyingPaperPlane.svg"
                onClicked: {
                    if (mainWindow.allowViewSwitch()) {
                        mainWindow.closeIndicatorDrawer()
                        mainWindow.showFlyView()
                    }
                }
            }

            SubMenuButton {
                objectName: "toolbar_viewPlan"
                implicitHeight: root._toolButtonHeight
                Layout.fillWidth: true
                text: qsTr("Plan")
                imageResource: "/qmlimages/Plan.svg"
                visible: root._engineer || root._corePlugin.customerCanPlan === true
                onClicked: {
                    if (mainWindow.allowViewSwitch()) {
                        mainWindow.closeIndicatorDrawer()
                        mainWindow.showPlanView()
                    }
                }
            }

            SubMenuButton {
                objectName: "toolbar_viewAnalyze"
                implicitHeight: root._toolButtonHeight
                Layout.fillWidth: true
                text: qsTr("Analyze")
                imageResource: "/qmlimages/Analyze.svg"
                visible: QGroundControl.corePlugin.showAdvancedUI
                onClicked: {
                    if (mainWindow.allowViewSwitch()) {
                        mainWindow.closeIndicatorDrawer()
                        mainWindow.showAnalyzeTool()
                    }
                }
            }

            SubMenuButton {
                id: setupButton
                objectName: "toolbar_viewConfigure"
                implicitHeight: root._toolButtonHeight
                Layout.fillWidth: true
                text: qsTr("Configure")
                imageResource: "/res/GearWithPaperPlane.svg"
                visible: root._engineer
                onClicked: {
                    if (mainWindow.allowViewSwitch()) {
                        mainWindow.closeIndicatorDrawer()
                        mainWindow.showVehicleConfig()
                    }
                }
            }

            SubMenuButton {
                id: settingsButton
                objectName: "toolbar_viewSettings"
                implicitHeight: root._toolButtonHeight
                Layout.fillWidth: true
                text: qsTr("Settings")
                imageResource: "/res/QGCLogoWhite.svg"
                visible: root._engineer && !QGroundControl.corePlugin.options.combineSettingsAndSetup
                onClicked: {
                    if (mainWindow.allowViewSwitch()) {
                        mainWindow.closeIndicatorDrawer()
                        mainWindow.showSettingsTool()
                    }
                }
            }

            // Open to customers: their own NTRIP account for RTK corrections
            SubMenuButton {
                objectName: "toolbar_efrxRtk"
                implicitHeight: root._toolButtonHeight
                Layout.fillWidth: true
                text: qsTr("RTK corrections")
                imageResource: "/qmlimages/GPS.svg"
                onClicked: {
                    if (mainWindow.allowViewSwitch()) {
                        mainWindow.closeIndicatorDrawer()
                        mainWindow.showTool(qsTr("RTK corrections"), "qrc:/Custom/qml/EFRX/RtkCorrections.qml", "/qmlimages/GPS.svg")
                    }
                }
            }

            SubMenuButton {
                objectName: "toolbar_efrxWhatsNew"
                implicitHeight: root._toolButtonHeight
                Layout.fillWidth: true
                text: qsTr("What's new")
                imageResource: "/InstrumentValueIcons/information-outline.svg"
                visible: root._corePlugin.updater && root._corePlugin.updater.releaseNotes !== ""
                onClicked: {
                    mainWindow.closeIndicatorDrawer()
                    root._corePlugin.updater.showWhatsNew()
                }
            }

            SubMenuButton {
                objectName: "toolbar_efrxConfigurator"
                implicitHeight: root._toolButtonHeight
                Layout.fillWidth: true
                text: qsTr("EFRX Configurator")
                imageResource: "/res/GearWithPaperPlane.svg"
                visible: root._engineer
                onClicked: {
                    mainWindow.closeIndicatorDrawer()
                    if (!root._corePlugin.openConfigurator()) {
                        QGroundControl.showMessageDialog(root, qsTr("EFRX Configurator"),
                            qsTr("Could not open a browser. Open %1 in the remote's browser while EFRX GCS stays in engineer mode.").arg(root._corePlugin.configuratorUrl),
                            Dialog.Ok)
                    }
                }
            }

            SubMenuButton {
                objectName: "toolbar_efrxEngineerPin"
                implicitHeight: root._toolButtonHeight
                Layout.fillWidth: true
                text: qsTr("Engineer PIN")
                imageResource: "/res/QGCLogoWhite.svg"
                visible: root._engineer
                onClicked: {
                    if (mainWindow.allowViewSwitch()) {
                        root._showEngineerPage()
                    }
                }
            }

            SubMenuButton {
                objectName: "toolbar_efrxLock"
                implicitHeight: root._toolButtonHeight
                Layout.fillWidth: true
                text: qsTr("Lock")
                imageResource: "/res/OpenDoor.svg"
                visible: root._engineer
                onClicked: {
                    if (mainWindow.allowViewSwitch()) {
                        mainWindow.closeIndicatorDrawer()
                        mainWindow.showFlyView()
                        root._corePlugin.lock()
                    }
                }
            }

            SubMenuButton {
                id: closeButton
                objectName: "toolbar_viewClose"
                implicitHeight: root._toolButtonHeight
                Layout.fillWidth: true
                text: qsTr("Close")
                imageResource: "/res/OpenDoor.svg"
                onClicked: {
                    if (mainWindow.allowViewSwitch()) {
                        mainWindow.closeIndicatorDrawer()
                        // Route through the window close handler so the unsaved
                        // mission / pending parameter / active connection checks
                        // run, matching the desktop window-close behavior.
                        mainWindow.close()
                    }
                }
            }

            ColumnLayout {
                id: versionColumnLayout
                Layout.fillWidth: true
                Layout.columnSpan: 2
                spacing: 0

                QGCButton {
                    objectName: "toolbar_updateButton"
                    small: true
                    Layout.alignment: Qt.AlignHCenter
                    Layout.bottomMargin: ScreenTools.defaultFontPixelHeight / 2
                    text: qsTr("Update")
                    primary: true
                    visible: QGroundControl.newStableVersion !== ""
                    onClicked: {
                        mainWindow.closeIndicatorDrawer()
                        Qt.openUrlExternally(QGroundControl.corePlugin.stableDownloadUrl)
                    }
                }

                QGCLabel {
                    id: versionLabel
                    Layout.fillWidth: true
                    horizontalAlignment: Text.AlignHCenter
                    text: qsTr("%1 Version").arg(QGroundControl.appName)
                    font.pointSize: ScreenTools.smallFontPointSize
                    wrapMode: QGCLabel.WordWrap

                    // Hidden engineer access: tap 5 times, or long press (Shift+click on desktop)
                    QGCMouseArea {
                        anchors.fill: parent
                        anchors.margins: -ScreenTools.defaultFontPixelHeight / 2

                        property int _taps: 0

                        Timer {
                            id: tapReset
                            interval: 3000
                            onTriggered: parent._taps = 0
                        }

                        onClicked: (mouse) => {
                            if (mouse.modifiers & Qt.ShiftModifier) {
                                root._showEngineerPage()
                                return
                            }
                            _taps++
                            tapReset.restart()
                            if (_taps >= 5) {
                                _taps = 0
                                root._showEngineerPage()
                            }
                        }
                        onPressAndHold: root._showEngineerPage()
                    }
                }

                QGCLabel {
                    Layout.fillWidth: true
                    horizontalAlignment: Text.AlignHCenter
                    text: QGroundControl.qgcVersion
                    font.pointSize: ScreenTools.smallFontPointSize
                    wrapMode: QGCLabel.WrapAnywhere
                }

                QGCLabel {
                    Layout.fillWidth: true
                    horizontalAlignment: Text.AlignHCenter
                    text: QGroundControl.qgcAppDate
                    font.pointSize: ScreenTools.smallFontPointSize
                    wrapMode: QGCLabel.WrapAnywhere
                    visible: QGroundControl.qgcDailyBuild
                }
            }
        }
    }
}
