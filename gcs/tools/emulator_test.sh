#!/usr/bin/env bash
# Boot test of the EFRX GCS APK on an Android emulator, run by .github/workflows/gcs-android.yml.
# Installs the APK on a fresh device like a new SIYI remote, starts it, and checks that:
#   * the QGC main window comes up (no black screen, no Android settings page on top, no crash)
#   * every EFRX QML override and page compiles (EFRX_SMOKE lines in logcat)
#   * the menu, the engineer access and the language look right (screenshots, checked by eye)
#   gcs/tools/emulator_test.sh <apk> <results dir>
set -u

APK="$1"
OUT="$2"
PKG=au.com.elkfishrobotics.efrxgcs
mkdir -p "$OUT"
fail=0

shot() { adb exec-out screencap -p > "$OUT/$1.png"; echo "screenshot $1"; }
dp() { echo $(( $1 * DENSITY / 160 )); }

adb wait-for-device
# Wait for a full boot and a working package manager (the locale change restarts the framework once)
for _ in $(seq 1 90); do
    if [ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = "1" ] && adb shell pm path android >/dev/null 2>&1; then
        break
    fi
    sleep 5
done
sleep 20
adb shell getprop ro.build.version.release | sed 's/^/Android /'
adb shell getprop persist.sys.locale | sed 's/^/locale /'

installed=0
for attempt in 1 2 3 4 5; do
    if adb install -r -g "$APK"; then installed=1; break; fi
    echo "install attempt $attempt failed, retrying"
    sleep 20
done
[ "$installed" = 1 ] || { echo "::error::adb install failed"; exit 1; }
adb shell setprop debug.efrx.smoke 1
adb logcat -c
adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null

# First start: the app extracts its libraries, QGC loads, the What's new window opens.
# In smoke mode the app closes What's new by itself 60 s after the main window is up.
sleep 45
shot 01_first_start

SIZE=$(adb shell wm size | grep -oE '[0-9]+x[0-9]+' | tail -1)
W=${SIZE%x*}
H=${SIZE#*x}
DENSITY=$(adb shell wm density | grep -oE '[0-9]+' | tail -1)
# The app is landscape only
if [ "$H" -gt "$W" ]; then t=$W; W=$H; H=$t; fi
echo "screen ${W}x${H} density $DENSITY"

adb shell dumpsys activity activities | grep -E "mResumedActivity|topResumedActivity" | tee "$OUT/top_activity.txt"
if ! grep -q "$PKG" "$OUT/top_activity.txt"; then
    echo "::error::EFRX GCS is not the app on screen (another activity, like Android settings, is on top)"
    fail=1
fi
if [ -z "$(adb shell pidof "$PKG")" ]; then
    echo "::error::EFRX GCS is not running"
    fail=1
fi

sleep 40
shot 02_fly_view

# Main menu: the logo at the left of the toolbar
adb shell input tap "$(dp 40)" "$(dp 24)"
sleep 3
shot 03_menu

# Close the menu by tapping the map
adb shell input tap "$((W / 2))" "$((H * 2 / 3))"
sleep 3

# Fallback engineer access: 7 taps in the top right corner
for _ in 1 2 3 4 5 6 7; do
    adb shell input tap "$((W - $(dp 16)))" "$(dp 16)"
    sleep 0.3
done
sleep 3
shot 04_engineer_access

adb logcat -d > "$OUT/logcat.txt"
grep -E "EFRX|Custom\." "$OUT/logcat.txt" > "$OUT/logcat_efrx.txt" || true
grep -E "EFRX_SMOKE" "$OUT/logcat.txt" || true

if grep -qE "EFRX_SMOKE.*result FAIL" "$OUT/logcat.txt" || ! grep -qE "EFRX_SMOKE.*result PASS" "$OUT/logcat.txt"; then
    echo "::error::EFRX QML smoke check did not pass (see logcat_efrx.txt)"
    fail=1
fi
if grep -E "FATAL EXCEPTION|Fatal signal" "$OUT/logcat.txt" | grep -q .; then
    if grep -B2 -A20 -E "FATAL EXCEPTION|Fatal signal" "$OUT/logcat.txt" | grep -q "$PKG"; then
        echo "::error::EFRX GCS crashed"
        grep -A30 -E "FATAL EXCEPTION|Fatal signal" "$OUT/logcat.txt" | head -60
        fail=1
    fi
fi
grep -iE "qml.*(error|is not a type|unavailable)|ReferenceError|TypeError" "$OUT/logcat.txt" | grep -i "$PKG\|qml" | head -40 > "$OUT/qml_warnings.txt" || true

exit $fail
