pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

import QGroundControl
import QGroundControl.Controls
import QGroundControl.FactControls
import QGroundControl.GPS

// RTK corrections page, open to customers (menu > RTK corrections).
// The customer enters their own NTRIP caster account. EFRX GCS fetches the corrections over the remote's internet
// (Wi-Fi or a phone hotspot) and sends them to the drone over the radio link (GPS_RTCM_DATA), where ArduPilot passes
// them to the GPS. Everything else in Application Settings stays behind the engineer PIN.
// The details are QGC's own NTRIP settings, so the engineer sees the same values in Application Settings > RTK.
Rectangle {
    id: root
    color: qgcPal.window

    readonly property NTRIPSettings _ntrip:   QGroundControl.settingsManager.ntripSettings
    readonly property NTRIPManager  _ntripMgr: QGroundControl.gpsManager.ntrip
    readonly property var  _vehicle:     QGroundControl.multiVehicleManager.activeVehicle
    readonly property bool _active:      root._ntrip.ntripServerConnectEnabled.rawValue
    readonly property real _margins:     ScreenTools.defaultFontPixelHeight
    readonly property real _fieldWidth:  ScreenTools.defaultFontPixelWidth * 30
    // GPS_FIX_TYPE: 5 RTK float, 6 RTK fixed
    readonly property int  _fixType:     root._vehicle ? root._vehicle.gps.lock.rawValue : 0

    QGCPalette { id: qgcPal }

    // MainWindow calls these on whichever page fills the tool drawer; nothing to do here.
    function showSettingsPage(settingsPage) { }
    function showParametersPanel() { }
    function showVehicleComponentPanel(vehicleComponent) { }

    QGCFlickable {
        anchors.fill:    parent
        anchors.margins: root._margins
        contentWidth:    width
        contentHeight:   column.implicitHeight
        clip:            true

        ColumnLayout {
            id:      column
            width:   Math.min(parent.width, ScreenTools.defaultFontPixelWidth * 90)
            x:       (parent.width - width) / 2
            spacing: root._margins

            QGCLabel {
                Layout.fillWidth: true
                wrapMode:         Text.WordWrap
                text: qsTr("Enter the NTRIP account from your RTK provider. The remote needs internet (Wi-Fi or a phone hotspot). " +
                           "Corrections go to the drone over the radio link and give centimetre positioning. " +
                           "Once connected, it reconnects by itself every time EFRX GCS starts.")
            }

            // Drone side: what the corrections are doing
            QGCGroupBox {
                heading: qsTr("Drone GPS")

                LabelledLabel {
                    Layout.fillWidth: true
                    label:     qsTr("Fix")
                    labelText: !root._vehicle ? qsTr("No drone connected")
                               : root._fixType >= 6 ? qsTr("RTK fixed")
                               : root._fixType === 5 ? qsTr("RTK float")
                               : root._vehicle.gps.lock.enumStringValue
                }

                LabelledLabel {
                    Layout.fillWidth: true
                    label:     qsTr("Satellites")
                    labelText: root._vehicle ? root._vehicle.gps.count.valueString : "-"
                    visible:   !!root._vehicle
                }
            }

            NTRIPConnectionStatus {
                Layout.fillWidth: true
            }

            QGCGroupBox {
                heading: qsTr("NTRIP caster")

                QGCLabel {
                    Layout.fillWidth: true
                    wrapMode:         Text.WordWrap
                    font.pointSize:   ScreenTools.smallFontPointSize
                    text:             qsTr("Disconnect first to change these.")
                    visible:          root._active
                }

                LabelledFactTextField {
                    Layout.fillWidth:        true
                    label:                   qsTr("Host")
                    fact:                    root._ntrip.ntripServerHostAddress
                    textFieldPreferredWidth: root._fieldWidth
                    textField.inputMethodHints: Qt.ImhNoAutoUppercase | Qt.ImhUrlCharactersOnly | Qt.ImhNoPredictiveText
                    enabled:                 !root._active
                }

                LabelledFactTextField {
                    Layout.fillWidth:        true
                    label:                   qsTr("Port")
                    fact:                    root._ntrip.ntripServerPort
                    textFieldPreferredWidth: root._fieldWidth
                    textField.inputMethodHints: Qt.ImhDigitsOnly
                    enabled:                 !root._active
                }

                LabelledFactTextField {
                    Layout.fillWidth:        true
                    label:                   qsTr("Username")
                    fact:                    root._ntrip.ntripUsername
                    textFieldPreferredWidth: root._fieldWidth
                    textField.inputMethodHints: Qt.ImhNoAutoUppercase | Qt.ImhNoPredictiveText
                    enabled:                 !root._active
                }

                NTRIPPasswordField {
                    enabled: !root._active
                }

                FactCheckBoxSlider {
                    Layout.fillWidth: true
                    text:    qsTr("Use TLS (encrypted, usually port 443)")
                    fact:    root._ntrip.ntripUseTls
                    enabled: !root._active
                }
            }

            // Mountpoint field plus Browse, which lists the caster's mountpoints nearest the drone
            NTRIPMountpointBrowser {
                Layout.fillWidth: true
            }

            QGCLabel {
                Layout.fillWidth: true
                wrapMode:         Text.WordWrap
                font.pointSize:   ScreenTools.smallFontPointSize
                color:            qgcPal.colorGrey
                text: qsTr("Pick a mountpoint within about 20 km of the job, or a network (VRS) one: EFRX GCS sends the drone's " +
                           "position to the caster for those. The GPS indicator in the top bar also shows the RTK status.")
            }
        }
    }
}
