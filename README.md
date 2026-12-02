# EFRX Configurator

Betaflight style configurator for ArduPilot, by Elk Fish Robotics, powered by EFRX.
Runs in Chrome or Edge (desktop, ChromeOS), talks MAVLink to the flight controller over Web Serial,
installs as an app and works offline.

## Tabs

| Tab | What it does |
| --- | --- |
| Setup | Live attitude and vibration, pre-arm messages, 6 position accel cal, level, sensors health, messages, parameter backup, reboot |
| **Frame** (v0.2) | Frame class and type picker for Copter (FRAME_) and quadplane (Q_FRAME_), diagrams for all 43 ArduPilot matrix layouts, motor output check with one click SERVOn_FUNCTION assignment |
| Ports | SERIALn protocol, baud and options |
| Receiver | Live RC channels and RSSI, flight mode slots with live highlight, RCMAP |
| Motors | Frame diagram with click to spin, motor test by test order, live outputs, MOT_ settings, **ESC calibration** (v0.4): Copter auto calibration (ESC_CALIBRATION=3), DShot detection, quadplane Q_ESC_CAL, Plane throttle passthrough with restore |
| **Battery** (v0.2) | Live BATTERY_STATUS (cells when reported), monitor setup for BATT to BATT9, voltage and current calibration from multimeter readings, chemistry and cell count threshold presets |
| Failsafe | Radio, battery, GCS, EKF, geofence and RTL for Copter (Plane fields where present) |
| Compass | Device decode from COMPASS_DEV_ID, use/external/orientation, onboard calibration, MagFit log check |
| **RTK GPS** (v0.2) | GPS1/GPS2 fix, accuracy and RTK baseline; GPS setup (type, auto config, inject target, rate, antenna offsets, constellations); RTCM corrections from an NTRIP caster or a base receiver on USB |
| **PID Tuning** (v0.3) | Rate PID table (P, I, D, FF, IMAX, filters, SMAX) for Copter, Plane and quadplane Q_A_, gain sliders, gyro/accel filters and both harmonic notches, response limits, AutoTune setup and switch assignment, live PID_TUNING plots (GCS_PID_MASK set on start, restored on stop) |
| **Logs** (v0.3) | List, download (with gap fill), erase onboard DataFlash logs; **v0.5.5**: each download is saved to the Downloads folder as `log_<id>_<date>.bin` and opened in the viewer, with View and Save .BIN on every downloaded row; open a local .BIN; plot up to 8 fields with presets, per instance series, MSG/ERR list, MagFit check |
| **Missions** (v0.3) | Satellite or OSM map, click to add and drag waypoints, command editor with labelled params, read/write/clear over the MAVLink mission protocol, distance and time estimate, .waypoints (QGC WPL 110) open and save |
| Parameters | Search names and descriptions, edit, load .param (Mission Planner or QGC format) as staged diff, save file, refresh. **v0.4**: units, range and description for every parameter (from ArduPilot's param docs, bundled for offline use), dropdowns for enum values, bitmask checkboxes, out of range and reboot flags |
| **Firmware** (v0.4, mirror v0.5) | Flash an .apj over USB through the ArduPilot bootloader: download from firmware.ardupilot.org for the detected board (Copter, Heli, Plane, Rover, Sub; stable, beta, latest) or open a local file, board id check, erase, write, CRC verify, reboot. Also reachable from the connect screen for boards with no firmware |

Edits are staged across tabs and written with **Save to FC**; each write waits for the PARAM_VALUE echo.
Parameters that need a reboot (SERIAL, FRAME, GPS type, battery pins and similar) prompt for one.

**Demo vehicle**: a simulated ArduCopter 4.6 quad that answers the same protocol (params, streams,
motor test, accel cal, compass cal, battery, GPS, PID_TUNING, three onboard logs, a stored mission). With the demo vehicle the RTK tab uses a simulated
caster, so the whole correction flow (3D fix, then Float, then Fixed) works without hardware.

## RTK and NTRIP

Corrections are framed (RTCM 3, CRC-24Q checked), counted by message type, and sent to the autopilot as
`GPS_RTCM_DATA` with the same fragmentation rules as QGroundControl. The base station position from
1005/1006 gives the live baseline to the vehicle.

**NTRIP caster**: v1 and v2 (chunked), TLS, source table with mountpoints sorted by distance, GGA for VRS
and nearest base. Presets for AUSCORS (Geoscience Australia account) and RTK2go.

Browsers cannot open TCP connections, so the caster connection goes through a small bridge on the same computer:

```bash
python3 tools/ntrip_bridge.py            # ws://localhost:2102, Python 3.8+, no packages needed
python3 tools/ntrip_bridge.py --allow-port 2101 --allow-port 443 -v
```

It listens on localhost only. Chrome may ask once to allow local network access for the page.

**Base on USB**: plug a base receiver or a correction radio into the laptop and choose its port. RTCM is
picked out of the stream; NMEA or UBX on the same port is ignored. No bridge needed.

## Updates

- **App updates:** when a new version is deployed, a prompt says "Update available" with the new version number. Update now reloads into it (it disconnects the vehicle first). Later keeps the current session; the app checks again every 15 min and when it comes back to the foreground.
- **Vehicle firmware:** on connect, if the FC runs older firmware than the latest stable in the mirror, a dialog offers to open the Firmware tab, like QGroundControl's notice. "Don't remind me" skips that version.

## Develop

```bash
npm ci
npm run dev            # http://localhost:5173
npm test               # simulator protocol, DataFlash reader, RTCM/frames, RTK flow against the demo vehicle
npm run test:ntrip     # NTRIP client through the real bridge against a fake caster (v1, v2, TLS, auth)
npm run test:codec     # MAVLink codec cross test against pymavlink (pip install pymavlink)
npm run build          # PWA in dist/ (service worker precaches everything)
npm run build:preview  # single file build in dist-single/ (used for the claude.ai preview)
npm run gen:mavlink    # regenerate src/mavlink/defs.ts from pymavlink's ardupilotmega dialect
npm run gen:frames     # regenerate src/vehicle/frames.gen.ts from an ArduPilot checkout at ../ardupilot
npm run gen:boards     # board id table (src/firmware/boards.gen.ts) from ../ardupilot hwdef files
npm run gen:params     # parameter docs (src/vehicle/paramMeta.gen.json) from param_parse.py --format json output in ../pm/<Vehicle>/
```

## Deploy (GitHub Pages)

1. Create a repo (for example `efr/efrx-configurator`) and push this folder to `main`.
2. Settings > Pages > Source: **GitHub Actions**.
3. The `Deploy to GitHub Pages` workflow tests, builds and publishes on every push.
4. Open the Pages URL in Chrome, connect once, then use the install icon in the address bar
   (or the Install app button on the connect screen). After that it opens in its own window and works offline.

Web Serial needs HTTPS (GitHub Pages is) or localhost.

## Layout

```
src/mavlink/   codec (MAVLink 1/2 parser and encoder), generated message definitions, ArduPilot enums
src/link/      Web Serial transport, demo vehicle simulator
src/vehicle/   Vehicle state and protocol, frames (generated from ArduPilot), DataFlash reader
src/firmware/  .apj parser, bootloader protocol client, simulated bootloader, board id table
src/gnss/      RTCM 3 framer and decoder, GPS_RTCM_DATA packing, NTRIP client, corrections manager, demo caster
src/ui/        Preact UI: connect screen, shell, tabs, staged edits, frame diagram
tools/         MAVLink and frame generators, NTRIP bridge
test/          protocol, codec, RTCM, NTRIP and DataFlash tests, fake caster
```

## Sources

- Motor layouts: ArduPilot `libraries/AP_Motors/AP_MotorsMatrix.cpp`.
- GPS and battery parameter options: ArduPilot `AP_GPS` and `AP_BattMonitor` parameter metadata.
- Battery volts per cell: ArduPilot Methodic Configurator `battery_cell_voltages.py`.
- GPS_RTCM_DATA fragmentation: QGroundControl `RTCMMAVLinkPacket.cc`.
- Log download behaviour: ArduPilot `AP_Logger_MAVLinkLogTransfer.cpp`. Mission protocol: `GCS_MAVLink/MissionItemProtocol.cpp`.
- Bootloader protocol and CRC: ArduPilot `Tools/AP_Bootloader/bl_protocol.cpp` and `Tools/scripts/uploader.py`. ESC calibration: `ArduCopter/esc_calibration.cpp`.
- Parameter documentation: ArduPilot `Tools/autotest/param_metadata/param_parse.py` (GPLv3 project; the generated text is ArduPilot's).
- Map data: OpenStreetMap contributors; imagery Esri World Imagery. Charts: uPlot. Map: Leaflet.

## Not yet

- MagFit fitting itself (the log check is in).
- Firmware: DFU flashing of boards with no ArduPilot bootloader (use STM32CubeProgrammer or Mission Planner once), and bootloader updates.
- firmware.ardupilot.org refuses downloads started by other websites, so the Pages workflow mirrors the boards listed in `firmware.json` into `/fw/` on every deploy and weekly. Boards not listed fall back to a link to save the .apj and open it manually. Add EFR's boards to `firmware.json` to make them one click.
- Map tiles are cached as you view them (network first); there is no bulk area download.
