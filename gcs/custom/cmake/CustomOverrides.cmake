# ============================================================================
# EFRX GCS build overrides
# Elk Fish Robotics customer ground station, built on QGroundControl.
# ============================================================================

# ----------------------------------------------------------------------------
# Branding
# ----------------------------------------------------------------------------
# CMake target name too, so no spaces. Also the Android launcher label.
set(QGC_APP_NAME "EFRX-GCS" CACHE STRING "App Name" FORCE)
set(QGC_APP_DESCRIPTION "Elk Fish Robotics ground control, powered by EFRX" CACHE STRING "Application description" FORCE)
set(QGC_ORG_NAME "Elk Fish Robotics" CACHE STRING "Organization name" FORCE)
set(QGC_ORG_DOMAIN "elkfishrobotics.com.au" CACHE STRING "Organization domain" FORCE)
set(QGC_PACKAGE_NAME "au.com.elkfishrobotics.efrxgcs" CACHE STRING "Package identifier" FORCE)
# Different from org.mavlink.qgroundcontrol, so it installs next to SIYI's own QGC build.
set(QGC_ANDROID_PACKAGE_NAME "au.com.elkfishrobotics.efrxgcs" CACHE STRING "Android package identifier" FORCE)

# ----------------------------------------------------------------------------
# Customer mode
# ----------------------------------------------------------------------------
# Engineer PIN used until it is changed on the remote. Only its SHA-256 hash is compiled in.
# Override with -DEFRX_DEFAULT_PIN=<digits> (the GitHub workflow reads the EFRX_DEFAULT_PIN secret).
set(EFRX_DEFAULT_PIN "7391" CACHE STRING "Engineer PIN until changed on the device (4 to 12 digits)")

# Let customers open Plan view without the engineer PIN.
option(EFRX_CUSTOMER_PLAN_VIEW "Customers can use Plan view" OFF)

# Customers get telemetry, video and map only. ON gives them arm, takeoff, land, RTL, flight modes and map actions.
option(EFRX_CUSTOMER_FLIGHT_CONTROLS "Customers can command the vehicle" OFF)

# Default video for SIYI cameras (A8 mini, ZR10, ZR30, ZT30 and similar) on their default IP.
set(EFRX_DEFAULT_RTSP_URL "rtsp://192.168.144.25:8554/main.264" CACHE STRING "Default RTSP video URL")

# ----------------------------------------------------------------------------
# Pushed updates
# ----------------------------------------------------------------------------
# efrx-gcs.json of the latest GitHub release: {"build": N, "version": "...", "apk": "<url>", "sha256": "...", "notes": "..."}.
# Empty turns update checks off. The workflow sets the build number and version.
set(EFRX_UPDATE_URL "https://github.com/Newcal/efrx-configurator/releases/latest/download/efrx-gcs.json" CACHE STRING "Update manifest URL")
set(EFRX_BUILD_NUMBER "0" CACHE STRING "Build number compared with the manifest")
set(EFRX_GCS_VERSION "dev" CACHE STRING "Version shown to users")
