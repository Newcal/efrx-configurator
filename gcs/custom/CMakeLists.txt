# ============================================================================
# EFRX GCS: QGroundControl custom build for Elk Fish Robotics customers
# ============================================================================

message(STATUS "QGC: Adding EFRX custom plugin")

# ============================================================================
# Android package overlay (launcher icon)
# ============================================================================

if(ANDROID)
    set(CUSTOM_ANDROID_DIR "${CMAKE_CURRENT_SOURCE_DIR}/android")
    file(GLOB_RECURSE CUSTOM_ANDROID_FILES CONFIGURE_DEPENDS LIST_DIRECTORIES FALSE "${CUSTOM_ANDROID_DIR}/*")
    if(CUSTOM_ANDROID_FILES)
        set(DEFAULT_ANDROID_DIR "${CMAKE_SOURCE_DIR}/android")
        set(FINAL_ANDROID_DIR "${CMAKE_BINARY_DIR}/${QGC_CUSTOM_DIR}/android")
        file(GLOB_RECURSE DEFAULT_ANDROID_FILES CONFIGURE_DEPENDS LIST_DIRECTORIES FALSE "${DEFAULT_ANDROID_DIR}/*")

        # Recreate the merge so removed source files cannot remain stale.
        file(REMOVE_RECURSE "${FINAL_ANDROID_DIR}")
        file(COPY "${DEFAULT_ANDROID_DIR}/" DESTINATION "${FINAL_ANDROID_DIR}")
        file(COPY "${CUSTOM_ANDROID_DIR}/" DESTINATION "${FINAL_ANDROID_DIR}")

        set(QGC_ANDROID_PACKAGE_SOURCE_DIR "${FINAL_ANDROID_DIR}")
        set(QGC_ANDROID_PACKAGE_SOURCE_DIR "${FINAL_ANDROID_DIR}" PARENT_SCOPE)
        # Pushed updates open Android's package installer
        qt_add_android_permission(${CMAKE_PROJECT_NAME} NAME android.permission.REQUEST_INSTALL_PACKAGES)
        message(STATUS "QGC: EFRX Android package template: ${QGC_ANDROID_PACKAGE_SOURCE_DIR}")
    endif()
endif()

# ============================================================================
# Customer mode settings
# ============================================================================

if(NOT EFRX_DEFAULT_PIN MATCHES "^[0-9][0-9][0-9][0-9]([0-9]?)([0-9]?)([0-9]?)([0-9]?)([0-9]?)([0-9]?)([0-9]?)([0-9]?)$")
    message(FATAL_ERROR "EFRX_DEFAULT_PIN must be 4 to 12 digits")
endif()
# Must match EfrxPlugin::_hashPin: SHA-256 of "efrx-gcs:" + PIN, lower case hex.
string(SHA256 EFRX_DEFAULT_PIN_SHA256 "efrx-gcs:${EFRX_DEFAULT_PIN}")

if(EFRX_DEFAULT_PIN STREQUAL "7391")
    message(WARNING "EFRX: building with the default engineer PIN. Set -DEFRX_DEFAULT_PIN for customer builds.")
endif()

# ============================================================================
# Resources
# ============================================================================

# Overrides of stock QGC resources. EfrxUrlInterceptor serves :/Custom<path> in place of <path>.
set(EFRX_LOGO "${CMAKE_CURRENT_SOURCE_DIR}/res/Images/EfrxLogo.svg")
set_source_files_properties("${EFRX_LOGO}" PROPERTIES QT_RESOURCE_ALIAS "QGCLogoFull.svg")
qt_add_resources(${CMAKE_PROJECT_NAME} efrx_brand
    PREFIX "/Custom/res"
    FILES "${EFRX_LOGO}"
)

set(EFRX_QML_OVERRIDE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/res/qml")
set(EFRX_QML_FILES
    "${EFRX_QML_OVERRIDE_DIR}/QGroundControl/Toolbar/SelectViewDropdown.qml"
    "${EFRX_QML_OVERRIDE_DIR}/EFRX/EngineerLock.qml"
    "${EFRX_QML_OVERRIDE_DIR}/EFRX/UpdatePrompt.qml"
    "${EFRX_QML_OVERRIDE_DIR}/EFRX/RtkCorrections.qml"
)
set_source_files_properties("${EFRX_QML_OVERRIDE_DIR}/QGroundControl/Toolbar/SelectViewDropdown.qml"
    PROPERTIES QT_RESOURCE_ALIAS "QGroundControl/Toolbar/SelectViewDropdown.qml"
)
set_source_files_properties("${EFRX_QML_OVERRIDE_DIR}/EFRX/EngineerLock.qml"
    PROPERTIES QT_RESOURCE_ALIAS "EFRX/EngineerLock.qml"
)
set_source_files_properties("${EFRX_QML_OVERRIDE_DIR}/EFRX/UpdatePrompt.qml"
    PROPERTIES QT_RESOURCE_ALIAS "EFRX/UpdatePrompt.qml"
)
set_source_files_properties("${EFRX_QML_OVERRIDE_DIR}/EFRX/RtkCorrections.qml"
    PROPERTIES QT_RESOURCE_ALIAS "EFRX/RtkCorrections.qml"
)
qt_add_resources(${CMAKE_PROJECT_NAME} efrx_qml
    PREFIX "/Custom/qml"
    FILES ${EFRX_QML_FILES}
)

# EFRX Configurator, one self-contained page (npm run build:embed in the configurator repo).
# EfrxBridge serves it on 127.0.0.1 in engineer mode.
set(EFRX_CONFIGURATOR_HTML "${CMAKE_CURRENT_SOURCE_DIR}/res/configurator/index.html")
if(NOT EXISTS "${EFRX_CONFIGURATOR_HTML}")
    message(FATAL_ERROR "EFRX: ${EFRX_CONFIGURATOR_HTML} missing. Build it with npm run build:embed and copy dist-embed/index.html there.")
endif()
qt_add_resources(${CMAKE_PROJECT_NAME} efrx_configurator
    PREFIX "/efrx/configurator"
    BASE "${CMAKE_CURRENT_SOURCE_DIR}/res/configurator"
    FILES "${EFRX_CONFIGURATOR_HTML}"
)

# Version and release notes of this build, shown in the "What's new" window (written by the workflow)
set(EFRX_RELEASE_JSON "${CMAKE_CURRENT_SOURCE_DIR}/res/release/release.json")
if(NOT EXISTS "${EFRX_RELEASE_JSON}")
    file(WRITE "${EFRX_RELEASE_JSON}" "{\"notes\": \"\", \"date\": \"\"}")
endif()
qt_add_resources(${CMAKE_PROJECT_NAME} efrx_release
    PREFIX "/efrx/release"
    BASE "${CMAKE_CURRENT_SOURCE_DIR}/res/release"
    FILES "${EFRX_RELEASE_JSON}"
)

# ============================================================================
# Plugin sources and definitions
# ============================================================================

set(_efrx_sources
    ${CMAKE_CURRENT_SOURCE_DIR}/src/EfrxUpdater.cc
    ${CMAKE_CURRENT_SOURCE_DIR}/src/EfrxUpdater.h
    ${CMAKE_CURRENT_SOURCE_DIR}/src/EfrxBridge.cc
    ${CMAKE_CURRENT_SOURCE_DIR}/src/EfrxBridge.h
    ${CMAKE_CURRENT_SOURCE_DIR}/src/EfrxPlugin.cc
    ${CMAKE_CURRENT_SOURCE_DIR}/src/EfrxPlugin.h
)
# Telemetry over the SIYI UniRC 7 built-in UART (Data Link set to UART), bridged to QGC's UDP autoconnect
if(ANDROID)
    list(APPEND _efrx_sources
        ${CMAKE_CURRENT_SOURCE_DIR}/src/EfrxSerialBridge.cc
        ${CMAKE_CURRENT_SOURCE_DIR}/src/EfrxSerialBridge.h
    )
endif()
set(CUSTOM_SOURCES ${_efrx_sources} PARENT_SCOPE)

set(CUSTOM_INCLUDE_DIRECTORIES
    ${CMAKE_CURRENT_SOURCE_DIR}/src
    PARENT_SCOPE
)

set(_efrx_definitions
    QGC_CUSTOM_BUILD
    CUSTOMHEADER="EfrxPlugin.h"
    CUSTOMCLASS=EfrxPlugin
    EFRX_DEFAULT_PIN_SHA256="${EFRX_DEFAULT_PIN_SHA256}"
    EFRX_DEFAULT_RTSP_URL="${EFRX_DEFAULT_RTSP_URL}"
    EFRX_UPDATE_URL="${EFRX_UPDATE_URL}"
    EFRX_GCS_VERSION="${EFRX_GCS_VERSION}"
    EFRX_BUILD_NUMBER=${EFRX_BUILD_NUMBER}
)
if(EFRX_CUSTOMER_PLAN_VIEW)
    list(APPEND _efrx_definitions EFRX_CUSTOMER_PLAN_VIEW)
endif()
if(EFRX_CUSTOMER_FLIGHT_CONTROLS)
    list(APPEND _efrx_definitions EFRX_CUSTOMER_FLIGHT_CONTROLS)
endif()
set(CUSTOM_DEFINITIONS ${_efrx_definitions} PARENT_SCOPE)

set(CUSTOM_QT_COMPONENTS
    Core
    Gui
    Network
    Quick
    PARENT_SCOPE
)
