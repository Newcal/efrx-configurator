# EFRX GCS

Elk Fish Robotics customer ground station for SIYI Android remotes, built on QGroundControl.

## What it does

**Customer mode** (default on every launch): telemetry only
- Fly view: live video and map, with the small window in the corner to swap them (tap it), telemetry values,
  instruments, flight mode and arming state shown read only, camera and gimbal controls.
- No vehicle commands: no arm or disarm, takeoff, land, RTL, pause, flight mode change, map go to, orbit or ROI.
  Build with `customer_flight_controls` ticked (or `-DEFRX_CUSTOMER_FLIGHT_CONTROLS=ON`) to give these back.
- **RTK corrections** (menu): the customer enters their own NTRIP account (host, port, username, password, TLS,
  mountpoint with Browse), connects, and sees the connection and the drone's fix (RTK fixed or float). The remote
  needs internet (Wi-Fi or hotspot); corrections go to the drone over the MAVLink link. It reconnects at every start
  once connected. These are QGC's own NTRIP settings, the same ones as Application Settings > RTK.
- Plan, Vehicle Configuration, Analyze, Application Settings and Firmware are hidden.
- Any path into those pages (toolbar indicators, prompts) shows the engineer PIN page instead.

**Engineer mode**
- Tap the top right corner of the screen 7 times within 4 s, from any view. Or open the menu (logo top left) and tap the
  "EFRX GCS Version" text 5 times (long press also works, Shift+click on desktop).
- Enter the PIN. Everything unlocks until you tap **Lock** or the app restarts.
- **EFRX Configurator** in the menu opens the configurator bundled in the APK (same version as the team link
  at build time) in the remote's browser at http://127.0.0.1:5761/. It shares EFRX GCS's link to the aircraft
  through a local WebSocket bridge, so keep EFRX GCS running in engineer mode. Nothing to install, works offline.
  The bridge listens on the remote itself only (127.0.0.1) and stops when you Lock. Firmware flashing is not
  available there (no USB to the flight controller); use the team link on a laptop for that.
- **Engineer PIN** in the menu changes the PIN on that remote.
- 5 wrong PINs lock the keypad for 60 s, doubling each further miss up to 15 min.

**Defaults**
- Video: RTSP `rtsp://192.168.144.25:8554/main.264` (SIYI camera default IP), Qt Multimedia backend with the
  hardware decoder, low latency off. GStreamer gave 1 to 6 fps or stalled on the MK32; low latency gave grey frames.
- EFRX dark theme from the Elk Fish Robotics logo. Full EFR logo on the splash screen, elk, fish and robot marks on the
  launcher icon and toolbar. All generated from `gcs/brand/efr_logo_1920x1080.png` by `python3 gcs/tools/make_logos.py`.
- English whatever the remote's system language (SIYI remotes ship in Chinese). Another language can still be picked in
  Application Settings.
- Data (tlogs, downloaded logs, missions, photos) is saved in the app's own folder, `Android/data/<package>/files`,
  which needs no storage permission. Android never opens its "All files access" page over the app, and the files
  are reachable over USB from a computer.
- Package `au.com.elkfishrobotics.efrxgcs`, so it installs next to SIYI's own QGC.

## Pushed updates

Every remote with EFRX GCS checks for a new build 15 s after start, then every 6 h, when it has internet.
If there is one, customers and engineers get a prompt: "EFRX GCS update available. Version x is ready. Update now?"
with **Update** and **Not now** (asks again at the next app start). Update downloads the APK, checks its SHA-256
and opens Android's installer; the app restarts on the new version with its settings, PIN and links kept.
The button is disabled while the aircraft is armed.

- After the update installs, the first start shows a **What's new** window with the notes of that build (once).
  Anyone can open it again from the menu: **What's new**. Write the notes when starting the workflow, items
  separated by `|`, e.g. `Telemetry only customer mode | Faster video start | EFRX Configurator 0.6.0`.
- The first time, Android asks to allow EFRX-GCS to install apps (Settings screen opens). Allow it, come back, tap Update.
- Updates come from the latest GitHub release of this repo (`efrx-gcs.json` + `EFRX-GCS.apk`), created by the
  workflow when **publish** is ticked. Builds are only published when the release keystore secrets are set,
  because Android only installs an update signed with the same key as the installed app.

## Build the APK (GitHub Actions)

Everything lives in this repository: `gcs/custom` (overlay), `gcs/patches` (customer mode patches to QGC),
`.github/workflows/gcs-android.yml`. The workflow checks out QGroundControl at the pinned commit (`QGC_REF`),
builds the configurator with `npm run build:embed`, bundles it, applies the overlay and builds the APK.

1. Add repository secrets (Settings > Secrets and variables > Actions):
   - `EFRX_DEFAULT_PIN`: the engineer PIN, 4 to 12 digits. Without it the build uses the public default.
   - `EFRX_KEYSTORE_BASE64` and `EFRX_KEYSTORE_PASSWORD`: a release keystore, so every new APK
     installs over the old one and keeps its settings. Create it once and keep a backup:
     ```bash
     keytool -genkeypair -v -keystore efrx.keystore -alias efrx -keyalg RSA -keysize 4096 \
       -validity 10000 -dname "CN=Elk Fish Robotics, O=Elk Fish Robotics, L=Fremantle, C=AU"
     base64 -w0 efrx.keystore > efrx.keystore.b64   # paste this file's content into the secret
     ```
2. Actions > **EFRX GCS Android** > Run workflow (or push a `gcs-v*` tag). About 40 to 60 min.
   Tick **publish** to push it to every remote, and write what is new in **notes** (shown in the prompt).
3. Download the `EFRX-GCS-android-cfg<version>` artifact. It contains `EFRX-GCS.apk` (arm64 and armv7).

To ship a new configurator version in the APK, run the workflow again after the configurator change is pushed.

## Install on the SIYI remote

```bash
adb install -r EFRX-GCS.apk
```
Or copy the APK to the remote over USB and open it with the file manager.

## UniRC 7 UART telemetry

With the remote's Data Link set to UART, the SIYI UniRC 7 / 7 Pro hands the flight controller's MAVLink to Android on a
built-in serial port (`/dev/ttyHS3` on the UniRC 7 Pro, firmware V1.0.3). Stock QGC on Android only lists USB serial
devices, so the Serial link shows "None Available". On this remote UDP can't be selected while UART is in use
("Data transmission conflict").

`EfrxSerialBridge` (Android builds only) opens that port at start and passes MAVLink both ways to QGC's UDP autoconnect
port on 127.0.0.1 (14550 by default), so the vehicle connects through the normal "UDP Link (AutoConnect)" with no Comm
Link to set up. Keep **Automatically open a connection over UDP** on (default).

- It never writes to the port before it has read valid, CRC checked MAVLink from it, and it releases a port that sends
  anything else (retried every 60 s). That makes it harmless on remotes where the port is something else.
- It keeps the baud rate SIYI's service set on the port, so set the rate in the remote's Data Link settings.
- Close UniGCS (force stop) while EFRX GCS runs: two apps reading the same port split the MAVLink stream.
- `/dev/ttyHS0` is the Bluetooth UART on the UniRC 7 Pro and is never opened. `/dev/ttyHS1` carries SIYI's own
  framed protocol (0xAA frames), not MAVLink.
- The UniRC 7 Pro firmware runs SELinux in Permissive mode, which lets an app open the port. If a SIYI update makes it
  Enforcing, the port will fail to open (logcat `Custom.EfrxSerialBridge`) and the app will need platform signing.

Check on the remote: `adb logcat | grep EfrxSerialBridge` shows `MAVLink seen on "/dev/ttyHS3" ... uplink enabled`
once the drone is powered.

## Handover checklist

1. Unlock engineer mode.
2. Telemetry link:
   - **UniRC 7 / 7 Pro**: nothing to set in EFRX GCS. On the remote, Data Link > Datalink 1 > Connection **UART**,
     Sky Baud Rate matching the flight controller's telemetry port (57600 by default). See *UniRC 7 UART telemetry*.
   - **Other remotes (MK32, MK15)**: Application Settings > Comm Links: set the SIYI datalink connection the remote
     uses (check the remote's manual or SIYI's own QGC settings). Tick Automatically Connect on Start.
3. Application Settings > Video: confirm the RTSP URL matches the camera.
4. Check units, map provider and offline map tiles for the customer site.
5. Lock. The settings stay; only the menus are locked.
6. Optional: turn on Android screen pinning (Settings > Security > App pinning) and pin EFRX GCS,
   so the customer cannot leave the app without the device PIN.

## Notes

- The PIN locks the app UI only. It does not stop someone plugging another GCS into the aircraft.
- `gcs/patches/0001-efrx-customer-telemetry-only.patch` guards the command controls in four upstream QML files.
  When moving `QGC_REF`, re-check that it applies (`git apply --check`).
- `custom/res/qml/QGroundControl/Toolbar/SelectViewDropdown.qml` is a copy of the upstream file
  with the EFRX changes. When updating QGC, diff it against `src/Toolbar/SelectViewDropdown.qml`.
- Build options in `custom/cmake/CustomOverrides.cmake`: `EFRX_CUSTOMER_PLAN_VIEW` (let customers
  use Plan), `EFRX_CUSTOMER_FLIGHT_CONTROLS`, `EFRX_DEFAULT_RTSP_URL`.
- Licence: QGroundControl is dual licensed Apache 2.0 or GPLv3. Under Apache 2.0 the build can be
  distributed closed source; keep QGC's licence and notice files.

## CI checks

Every run also builds an x86_64 APK and starts it on an Android 11 emulator set to Chinese (`gcs/tools/emulator_test.sh`):
the main window must come up with EFRX GCS on top, every EFRX QML override must compile, and nothing may crash.
Screenshots of the first start, Fly view, menu and engineer access are in the `efrx-emulator-results` artifact.
A build is only pushed to devices when this check passes.

