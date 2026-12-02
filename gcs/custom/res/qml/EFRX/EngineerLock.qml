import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

import QGroundControl
import QGroundControl.Controls

// Engineer access page.
// Customer mode: PIN pad that unlocks engineer mode. It also stands in for Vehicle
// Configuration, Application Settings and Analyze while the app is locked.
// Engineer mode: change the engineer PIN or lock the app again.
Rectangle {
    id: root
    color: qgcPal.window

    property var    _plugin:        QGroundControl.corePlugin
    property bool   _unlocked:      _plugin.engineerUnlocked === true
    property string _pin:           ""
    property string _message:       ""
    property bool   _messageIsError: false
    property int    _lockoutSecs:   0
    property real   _keySize:       ScreenTools.defaultFontPixelHeight * 4
    property real   _margins:       ScreenTools.defaultFontPixelHeight

    QGCPalette { id: qgcPal }

    // MainWindow calls these on whichever page fills the tool drawer. The real pages
    // handle them; while locked there is nothing to show.
    function showSettingsPage(settingsPage) { }
    function showParametersPanel() { }
    function showVehicleComponentPanel(vehicleComponent) { }

    function _refreshLockout() {
        _lockoutSecs = _plugin.lockoutSecondsRemaining
    }

    function _appendDigit(digit) {
        if (_lockoutSecs > 0 || _pin.length >= 12) {
            return
        }
        _message = ""
        _pin += digit
    }

    function _backspace() {
        _pin = _pin.slice(0, -1)
    }

    function _submitPin() {
        if (_pin.length === 0 || _lockoutSecs > 0) {
            return
        }
        if (_plugin.unlock(_pin)) {
            _pin = ""
            Qt.callLater(function() {
                mainWindow.showFlyView()
                mainWindow.showToolSelectDialog()
            })
        } else {
            _pin = ""
            _refreshLockout()
            _messageIsError = true
            _message = _lockoutSecs > 0 ? qsTr("Too many attempts.") : qsTr("Wrong PIN.")
        }
    }

    Component.onCompleted: _refreshLockout()

    Timer {
        interval: 1000
        repeat: true
        running: root._lockoutSecs > 0
        onTriggered: root._refreshLockout()
    }

    // Customer mode: PIN pad
    ColumnLayout {
        anchors.centerIn: parent
        spacing: root._margins
        visible: !root._unlocked

        Image {
            Layout.alignment: Qt.AlignHCenter
            Layout.preferredHeight: ScreenTools.defaultFontPixelHeight * 3
            fillMode: Image.PreserveAspectFit
            source: "/res/QGCLogoFull.svg"
            sourceSize.height: ScreenTools.defaultFontPixelHeight * 3
        }

        QGCLabel {
            Layout.alignment: Qt.AlignHCenter
            text: qsTr("ENGINEER ACCESS")
            font.pointSize: ScreenTools.mediumFontPointSize
            font.bold: true
            font.letterSpacing: 2
        }

        QGCLabel {
            Layout.alignment: Qt.AlignHCenter
            text: root._lockoutSecs > 0 ? qsTr("Try again in %1 s").arg(root._lockoutSecs) : qsTr("Enter the engineer PIN")
            color: root._lockoutSecs > 0 ? qgcPal.warningText : qgcPal.textSecondary
        }

        // PIN dots
        Row {
            Layout.alignment: Qt.AlignHCenter
            Layout.preferredHeight: ScreenTools.defaultFontPixelHeight * 1.5
            spacing: ScreenTools.defaultFontPixelWidth * 1.5

            Repeater {
                model: Math.max(4, root._pin.length)

                Rectangle {
                    width: ScreenTools.defaultFontPixelHeight
                    height: width
                    radius: width / 2
                    color: index < root._pin.length ? qgcPal.accent : "transparent"
                    border.color: qgcPal.borderSubtle
                    border.width: 2
                }
            }
        }

        QGCLabel {
            Layout.alignment: Qt.AlignHCenter
            text: root._message
            color: root._messageIsError ? qgcPal.errorText : qgcPal.successText
            visible: text !== ""
        }

        GridLayout {
            Layout.alignment: Qt.AlignHCenter
            columns: 3
            rowSpacing: ScreenTools.defaultFontPixelHeight / 2
            columnSpacing: rowSpacing
            enabled: root._lockoutSecs === 0

            Repeater {
                model: ["1", "2", "3", "4", "5", "6", "7", "8", "9"]

                QGCButton {
                    Layout.preferredWidth: root._keySize
                    Layout.preferredHeight: root._keySize * 0.8
                    text: modelData
                    pointSize: ScreenTools.largeFontPointSize
                    onClicked: root._appendDigit(modelData)
                }
            }

            QGCButton {
                Layout.preferredWidth: root._keySize
                Layout.preferredHeight: root._keySize * 0.8
                text: qsTr("Del")
                onClicked: root._backspace()
            }

            QGCButton {
                Layout.preferredWidth: root._keySize
                Layout.preferredHeight: root._keySize * 0.8
                text: "0"
                pointSize: ScreenTools.largeFontPointSize
                onClicked: root._appendDigit("0")
            }

            QGCButton {
                Layout.preferredWidth: root._keySize
                Layout.preferredHeight: root._keySize * 0.8
                text: qsTr("OK")
                primary: true
                enabled: root._pin.length > 0
                onClicked: root._submitPin()
            }
        }

        QGCButton {
            Layout.alignment: Qt.AlignHCenter
            text: qsTr("Back to Fly")
            onClicked: mainWindow.showFlyView()
        }
    }

    // Engineer mode: change PIN, lock
    ColumnLayout {
        anchors.centerIn: parent
        width: Math.min(parent.width - root._margins * 2, ScreenTools.defaultFontPixelWidth * 50)
        spacing: root._margins
        visible: root._unlocked

        QGCLabel {
            text: qsTr("ENGINEER MODE")
            font.pointSize: ScreenTools.mediumFontPointSize
            font.bold: true
            font.letterSpacing: 2
        }

        QGCLabel {
            Layout.fillWidth: true
            wrapMode: Text.WordWrap
            color: qgcPal.textSecondary
            text: qsTr("All menus are unlocked until you lock the app or it restarts. Set the comm link and video before handing the remote to the customer.")
        }

        QGCLabel { text: qsTr("Current PIN") }
        QGCTextField {
            id: currentPinField
            Layout.fillWidth: true
            echoMode: TextInput.Password
            numericValuesOnly: true
        }

        QGCLabel { text: qsTr("New PIN (4 to 12 digits)") }
        QGCTextField {
            id: newPinField
            Layout.fillWidth: true
            echoMode: TextInput.Password
            numericValuesOnly: true
        }

        QGCLabel { text: qsTr("Confirm new PIN") }
        QGCTextField {
            id: confirmPinField
            Layout.fillWidth: true
            echoMode: TextInput.Password
            numericValuesOnly: true
        }

        QGCLabel {
            Layout.fillWidth: true
            wrapMode: Text.WordWrap
            text: root._message
            color: root._messageIsError ? qgcPal.errorText : qgcPal.successText
            visible: text !== ""
        }

        RowLayout {
            spacing: root._margins

            QGCButton {
                text: qsTr("Change PIN")
                primary: true
                onClicked: {
                    if (newPinField.text !== confirmPinField.text) {
                        root._messageIsError = true
                        root._message = qsTr("New PINs do not match.")
                        return
                    }
                    const error = root._plugin.changePin(currentPinField.text, newPinField.text)
                    root._messageIsError = error !== ""
                    root._message = error !== "" ? error : qsTr("PIN changed.")
                    if (error === "") {
                        currentPinField.text = ""
                        newPinField.text = ""
                        confirmPinField.text = ""
                    }
                }
            }

            QGCButton {
                text: qsTr("Lock now")
                onClicked: {
                    mainWindow.showFlyView()
                    root._plugin.lock()
                }
            }
        }
    }
}
