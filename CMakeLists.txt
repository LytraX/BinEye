# 3.19: string(JSON) for the version
cmake_minimum_required(VERSION 3.19)

# Set policy for empty CONFIGURE_COMMAND in FetchContent
if(POLICY CMP0174)
  cmake_policy(SET CMP0174 NEW)
endif()

# BINEYE_VERSION (full), BINEYE_VERSION_NUMERIC and VERSION_MAJOR/MINOR/PATCH, from package.json
include("${CMAKE_SOURCE_DIR}/cmake/BinEyeVersion.cmake")
bineye_read_version("${CMAKE_SOURCE_DIR}/package.json")
# Configure again when the version changes
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${CMAKE_SOURCE_DIR}/package.json")

# The oldest macOS supported (BINEYE_MACOS_DEPLOYMENT_TARGET), shared with the vcpkg triplets and
# Info.plist. Set here, before project(), rather than in the presets and the workflow: every build
# gets it, and a -D can't make the app disagree with its ports or its plist (hence FORCE; a cache
# entry also survives the platform files' own set(CACHE)). Ignored off Apple.
include("${CMAKE_SOURCE_DIR}/cmake/BinEyeMacOS.cmake")
set(CMAKE_OSX_DEPLOYMENT_TARGET "${BINEYE_MACOS_DEPLOYMENT_TARGET}" CACHE STRING
  "The oldest macOS supported (cmake/BinEyeMacOS.cmake)" FORCE)

# BitsMixer's engine (src-shared/cpp: bitsmixer/ on BinEye's shared bineye/), with its vcpkg
# feature "engine", and the desktop
# host that runs it: BinEye itself started with --engine is the engine process, so the portable
# exe stays one file and the installers, the MSIX, the snap and the AppImage need nothing new
# (docs/en/architecture/bitsmixer/HOST.md). Set before project(): vcpkg installs the manifest's
# features when the toolchain runs there.
# On by default: the host links it. It needs Node at build time: the op table's
# generator and the self-test page's build are Node scripts (BM_NODE, or node on PATH). Off, the
# app builds without BitsMixer.
option(BINEYE_ENGINE "Build BitsMixer's engine and its desktop host (needs Node at build time)" ON)
if(BINEYE_ENGINE)
  list(APPEND VCPKG_MANIFEST_FEATURES engine headless requests)
  # Parse YAML's ryml needs c4core, whose port leaves out Windows on ARM64 though it builds there.
  # Only there: on every other platform an unsupported port still stops the configure
  # (vcpkg caches the options: a second configure has it already)
  if(VCPKG_TARGET_TRIPLET MATCHES "^arm64-windows"
     AND NOT "--allow-unsupported" IN_LIST VCPKG_INSTALL_OPTIONS)
    list(APPEND VCPKG_INSTALL_OPTIONS --allow-unsupported)
  endif()
endif()

project(BinEye VERSION ${BINEYE_VERSION_NUMERIC} LANGUAGES CXX)

# The legal files every package carries beside the app: the installer and the MSIX (bin), the
# Mac app (Resources). The AppImage and the snap get them in build.yml's linux job; the portable
# exe is one file, and its help pages show them
set(BINEYE_LEGAL_FILES
  "${CMAKE_SOURCE_DIR}/LICENSE.txt"
  "${CMAKE_SOURCE_DIR}/NOTICE.md"
  "${CMAKE_SOURCE_DIR}/THIRD-PARTY-NOTICES.txt")
if(BINEYE_ENGINE)
  # vcpkg's C packages (blake3) ask for C compile features, and the app links them through the
  # engine: C must be enabled here, not only in the engine's folder
  enable_language(C)
  if(APPLE)
    # BitsMixer's WKURLSchemeHandler (src-bin/bitsmixer/RouteSchemeMac.mm)
    enable_language(OBJCXX)
  endif()
endif()

message(STATUS "Version from package.json: ${BINEYE_VERSION} (numeric ${BINEYE_VERSION_NUMERIC})")

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

# macOS specific: Ensure SDK is found
if(APPLE)
    execute_process(
        COMMAND xcrun --show-sdk-path
        OUTPUT_VARIABLE MACOS_SDK_PATH
        OUTPUT_STRIP_TRAILING_WHITESPACE
    )
    set(CMAKE_OSX_SYSROOT ${MACOS_SDK_PATH})
endif()

# Set default build type if not specified
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE "Debug" CACHE STRING "Choose the type of build" FORCE)
endif()

# Define a platform-independent DEBUG macro
if(CMAKE_BUILD_TYPE STREQUAL "Debug")
  add_compile_definitions(BINEYE_DEBUG)
else()
  add_compile_definitions(BINEYE_RELEASE)
endif()

message(STATUS "Build type: ${CMAKE_BUILD_TYPE}")

# The Windows architecture: x64 or arm64. The packaging (file names, NSIS, the MSIX manifest and
# its VC runtime) follows it. Detected from the vcpkg triplet, which every build of this project
# passes, or - without a triplet - from the compiler: an amd64_arm64 developer environment
# (vcvarsall, CI's setup-msvc action) builds arm64 code on an x64 host. The x64 defaults keep today's
# names for builds that say nothing about the architecture.
set(BINEYE_ARCH "x64")
set(BINEYE_WIN_ARCH "win64")
if(VCPKG_TARGET_TRIPLET MATCHES "^arm64-")
  set(BINEYE_ARCH "arm64")
elseif(NOT VCPKG_TARGET_TRIPLET OR VCPKG_TARGET_TRIPLET MATCHES "^x64-")
  # no triplet (or an x64 one): the compiler decides, so a bare amd64_arm64 environment builds
  # arm64 too instead of silently packaging its arm64 exe as win64
  include(CheckCXXSourceCompiles)
  check_cxx_source_compiles(
    "#if !defined(_M_ARM64)\n#error not an arm64 compiler\n#endif\nint main() { return 0; }"
    BINEYE_COMPILER_IS_ARM64)
  if(BINEYE_COMPILER_IS_ARM64)
    set(BINEYE_ARCH "arm64")
  endif()
endif()
if(BINEYE_ARCH STREQUAL "arm64")
  set(BINEYE_WIN_ARCH "win-arm64")
endif()
if(WIN32)
  message(STATUS "Windows architecture: ${BINEYE_ARCH} (file name token: ${BINEYE_WIN_ARCH})")
endif()

# The portable exe is one file: the C++ runtime is linked statically (/MT), so it starts on a
# machine without the VC++ redistributable. The vcpkg ports must use the same runtime
if(BUILD_PORTABLE AND MSVC)
  if(DEFINED VCPKG_TARGET_TRIPLET AND NOT VCPKG_TARGET_TRIPLET MATCHES "-static$")
    message(FATAL_ERROR "BUILD_PORTABLE needs a static-runtime triplet (x64-windows-static or "
      "arm64-windows-static), not ${VCPKG_TARGET_TRIPLET}")
  endif()
  set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
endif()

find_package(fmt CONFIG REQUIRED)
find_package(json-c CONFIG REQUIRED)
find_package(httplib CONFIG REQUIRED)
find_package(CMakeRC CONFIG REQUIRED)
find_package(argparse CONFIG REQUIRED)

add_subdirectory(src-shared/cpp/lent)
if(BINEYE_ENGINE)
  add_subdirectory(src-shared/cpp)
  add_subdirectory(src-shared/cpp/headless)
endif()

include(FetchContent)
option(
  WEBVIEW_SOURCE_DIR
  "If set, will use this local directory instead of cloning from GitHub"
  ""
)

if(WEBVIEW_SOURCE_DIR)
  file(TO_CMAKE_PATH "${WEBVIEW_SOURCE_DIR}" WEBVIEW_SOURCE_DIR)
  set(
    FETCHCONTENT_SOURCE_DIR_webview
    "${WEBVIEW_SOURCE_DIR}"
    CACHE PATH "Override webview source with a local checkout")
endif()

# BitsMixer's route on Windows is WebView2's SharedBuffer, which needs SDK 1.0.1661 or later; the
# fork's default is 1.0.1150.38 (cmake/webview.cmake). The runtime only needs to be as new (it
# updates itself); an older one reports "unavailable" to BitsMixer and the rest of the app works.
set(WEBVIEW_MSWEBVIEW2_VERSION "1.0.2903.40" CACHE STRING "MS WebView2 SDK version" FORCE)

FetchContent_Declare(
  webview
  SOURCE_DIR "${WEBVIEW_SOURCE_DIR}"
  # GIT_REPOSITORY https://github.com/webview/webview.git
  # GIT_TAG        master
  # SOURCE_DIR will be picked up automatically if FETCHCONTENT_SOURCE_DIR_webview is set
)
FetchContent_MakeAvailable(webview)

# The production bundle (vite build), compiled into a static lib named assets_res. It comes from
# BINEYE_DIST_DIR (dist/ by default, CI's too); scripts/build-release.mjs points it at a bundle of
# its own, so a local Release build leaves dist/ alone. The names stay dist/... and package.json
# wherever it comes from: the server opens dist/ + path (src-bin/infrastructure/Server.cpp)
set(BINEYE_DIST_DIR "${CMAKE_SOURCE_DIR}/dist" CACHE PATH
  "The production bundle (vite build) the app embeds as dist/")

# CONFIGURE_DEPENDS: the build checks the list again, so a bundle built again (its hashed names
# change) is embedded by the next build, without a configure first
file(GLOB_RECURSE ASSETS_FILES CONFIGURE_DEPENDS "${BINEYE_DIST_DIR}/*")

cmrc_add_resource_library(assets_res
  ALIAS assets::res
  NAMESPACE assets
  WHENCE "${BINEYE_DIST_DIR}"
  PREFIX dist
  ${ASSETS_FILES}
)
cmrc_add_resources(assets_res
  WHENCE "${CMAKE_SOURCE_DIR}"
  "${CMAKE_SOURCE_DIR}/package.json"
)

set(APP_ICONS_DIR "${CMAKE_SOURCE_DIR}/assets/app-icons")

set_target_properties(assets_res PROPERTIES EXCLUDE_FROM_ALL TRUE)

set(RASTER_ICON_FILES
  "${APP_ICONS_DIR}/app-16.png"
  "${APP_ICONS_DIR}/app-32.png"
  "${APP_ICONS_DIR}/app-48.png"
  "${APP_ICONS_DIR}/app-64.png"
  "${APP_ICONS_DIR}/app-128.png"
  "${APP_ICONS_DIR}/app-256.png"
)

cmrc_add_resource_library(icons_res
  ALIAS icons::res
  NAMESPACE icons
  WHENCE "${APP_ICONS_DIR}"
  ${RASTER_ICON_FILES}
)

set_target_properties(icons_res PROPERTIES EXCLUDE_FROM_ALL TRUE)

# 🔧 Define platform-specific flags
set(EXECUTABLE_GUI_FLAG "")
if(WIN32)
  # VERSIONINFO (the exe's Details in Explorer), from the version above
  configure_file(
    "${CMAKE_SOURCE_DIR}/src-bin/version.rc.in"
    "${CMAKE_BINARY_DIR}/version.rc"
    @ONLY
  )
  set(RESOURCE_FILES
    "${CMAKE_SOURCE_DIR}/src-bin/resources.rc"
    "${CMAKE_BINARY_DIR}/version.rc"
  )
  set(EXECUTABLE_GUI_FLAG WIN32 ${RESOURCE_FILES})
elseif(APPLE)
  set(EXECUTABLE_GUI_FLAG MACOSX_BUNDLE)
endif()

add_executable(BinEye
  ${EXECUTABLE_GUI_FLAG}
    src-bin/bineye.cpp
    src-bin/infrastructure/Appearance.cpp
    src-bin/infrastructure/AtomicFile.cpp
    src-bin/infrastructure/Console.cpp
    src-bin/infrastructure/FileLock.cpp
    src-bin/infrastructure/FileMark.cpp
    src-bin/infrastructure/FileSystemBindings.cpp
    src-bin/infrastructure/ExternalUrlBindings.cpp
    src-bin/infrastructure/FileWrite.cpp
    src-bin/infrastructure/FrontPackageInfo.cpp
    src-bin/infrastructure/HostStorage.cpp
    src-bin/infrastructure/IconManager.cpp
    src-bin/infrastructure/InstallKind.cpp
    src-bin/infrastructure/PasteBindings.cpp
    src-bin/infrastructure/RecentFiles.cpp
    src-bin/infrastructure/SaveName.cpp
    src-bin/infrastructure/Server.cpp
    src-bin/infrastructure/SessionEnd.cpp
    src-bin/infrastructure/SidebarRules.cpp
    src-bin/infrastructure/SidebarWindow.cpp
    src-bin/infrastructure/UpdateCheck.cpp
    src-bin/infrastructure/UpdateRequest.cpp
    src-bin/infrastructure/WindowClose.cpp
    src-bin/infrastructure/WindowFront.cpp
    src-bin/infrastructure/WindowGeometry.cpp
    src-bin/infrastructure/WindowPlacement.cpp
)

# The update check's request (UpdateRequest.h), through the system's own HTTP stack
if(WIN32)
  set(BINEYE_UPDATE_REQUEST src-bin/infrastructure/UpdateRequestWin.cpp)
elseif(APPLE)
  set(BINEYE_UPDATE_REQUEST src-bin/infrastructure/UpdateRequestMac.mm)
else()
  set(BINEYE_UPDATE_REQUEST src-bin/infrastructure/UpdateRequestGtk.cpp)
endif()
target_sources(BinEye PRIVATE ${BINEYE_UPDATE_REQUEST})

# The AppImage's entry in the applications menu (MenuEntry.h)
if(UNIX AND NOT APPLE)
  target_sources(BinEye PRIVATE
    src-bin/infrastructure/MenuEntry.cpp
    src-bin/infrastructure/MenuEntryBindings.cpp
  )
endif()

# What the clipboard has, and the web view's paste (PasteBindings.h)
if(WIN32)
  target_sources(BinEye PRIVATE src-bin/infrastructure/PasteWin.cpp)
elseif(APPLE)
  target_sources(BinEye PRIVATE src-bin/infrastructure/PasteMac.mm)
else()
  target_sources(BinEye PRIVATE src-bin/infrastructure/PasteGtk.cpp)
endif()

# The app's background, dark and light (app.yaml's styles.app, the page's too): the window's colour
# from its first frame, before the page paints (Appearance.h, the webview fork's early_window)
function(bineye_app_colour name definition)
  file(STRINGS "${CMAKE_SOURCE_DIR}/app.yaml" line REGEX "^[ \t]*${name}:")
  set(hex "[0-9a-fA-F]")
  if(NOT line MATCHES "#(${hex}${hex}${hex}${hex}${hex}${hex})")
    message(FATAL_ERROR "app.yaml has no styles.app.${name} as '#rrggbb'")
  endif()
  target_compile_definitions(BinEye PRIVATE ${definition}=0x${CMAKE_MATCH_1})
endfunction()
bineye_app_colour(bgcolor BINEYE_APP_BGCOLOR)
bineye_app_colour(bgcolorLight BINEYE_APP_BGCOLOR_LIGHT)
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${CMAKE_SOURCE_DIR}/app.yaml")

# BitsMixer's desktop host (src-bin/bitsmixer, HOST.md): the host side is C++17 like the app; the
# engine process's entry point is a C++20 library of its own, linked privately, so the engine's
# C++20 doesn't reach the app's sources (std::filesystem::path::u8string changes type in C++20).
if(BINEYE_ENGINE)
  target_sources(BinEye PRIVATE
    src-bin/agents/AgentHost.cpp
    src-bin/bitsmixer/Bindings.cpp
    src-bin/bitsmixer/EngineHost.cpp
    src-bin/bitsmixer/Library.cpp
    src-bin/bitsmixer/Links.cpp
    src-bin/bitsmixer/WorkCopies.cpp
    src-bin/bitsmixer/Process.cpp
    src-bin/bitsmixer/SelfTest.cpp
  )
  if(WIN32)
    target_sources(BinEye PRIVATE src-bin/bitsmixer/RouteWebView2.cpp)
  elseif(APPLE)
    target_sources(BinEye PRIVATE src-bin/bitsmixer/RouteSchemeMac.mm)
  else()
    target_sources(BinEye PRIVATE src-bin/bitsmixer/LentFilesGtk.cpp src-bin/bitsmixer/RouteSchemeGtk.cpp)
  endif()
  target_compile_definitions(BinEye PRIVATE BINEYE_HAS_ENGINE)

  add_library(bineye_bm_engine STATIC src-bin/bitsmixer/EngineMain.cpp)
  target_compile_features(bineye_bm_engine PRIVATE cxx_std_20)
  target_include_directories(bineye_bm_engine PRIVATE ${CMAKE_SOURCE_DIR}/src-bin)
  target_link_libraries(bineye_bm_engine PRIVATE bm_engine_session)
  if(WIN32)
    target_compile_definitions(bineye_bm_engine PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN _WIN32_WINNT=0x0A00)
  endif()
  if(MSVC)
    target_compile_options(bineye_bm_engine PRIVATE /utf-8 /permissive-)
  endif()
  target_link_libraries(BinEye PRIVATE bineye_bm_engine)

  # The MCP server for agents (BinEye --mcp, MCP.md): its entry point is C++17, in a library that
  # keeps the script host's C++20 to itself as the engine's does
  add_library(bineye_agents STATIC src-bin/agents/McpMain.cpp)
  target_compile_features(bineye_agents PRIVATE cxx_std_20)
  target_include_directories(bineye_agents PRIVATE ${CMAKE_SOURCE_DIR}/src-bin)
  target_link_libraries(bineye_agents PRIVATE bineye_headless)
  if(WIN32)
    target_compile_definitions(bineye_agents PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN _WIN32_WINNT=0x0A00)
  endif()
  if(MSVC)
    target_compile_options(bineye_agents PRIVATE /utf-8 /permissive-)
  endif()
  target_link_libraries(BinEye PRIVATE bineye_agents bineye_running)
  # The chain library's JSON check (Library.cpp, bineye/record/json_check.h): a C++20 library
  # linked privately, as the engine's entry point is
  target_link_libraries(BinEye PRIVATE bineye_json_check)

  # The secrets on this device (src-bin/secrets, HOST.md): C++17 like the app, but for what they are
  # encrypted with (bineye_secrets)
  find_package(OpenSSL REQUIRED)
  set(BINEYE_SECRETS_SOURCES
    src-bin/secrets/DeviceSecrets.cpp
    src-bin/secrets/SecretsFile.cpp
  )
  if(WIN32)
    list(APPEND BINEYE_SECRETS_SOURCES src-bin/secrets/SystemKeyWin.cpp)
    set(BINEYE_SECRETS_LIBRARIES bineye_secrets crypt32)
  elseif(APPLE)
    list(APPEND BINEYE_SECRETS_SOURCES src-bin/secrets/SystemKeyMac.cpp)
    set(BINEYE_SECRETS_LIBRARIES bineye_secrets "-framework Security" "-framework CoreFoundation")
  else()
    list(APPEND BINEYE_SECRETS_SOURCES src-bin/secrets/SystemKeyLinux.cpp)
    find_package(PkgConfig REQUIRED)
    pkg_check_modules(GIO REQUIRED IMPORTED_TARGET gio-2.0 gio-unix-2.0)
    set(BINEYE_SECRETS_LIBRARIES bineye_secrets PkgConfig::GIO)
  endif()
  target_sources(BinEye PRIVATE ${BINEYE_SECRETS_SOURCES})
  target_link_libraries(BinEye PRIVATE ${BINEYE_SECRETS_LIBRARIES})

  # The HTTP requests a user sends (src-bin/requests, HOST.md, "Requests"): libcurl, and nothing of
  # the window or the engine, so that the tests have all of it
  find_package(CURL CONFIG REQUIRED)
  add_library(bineye_requests STATIC
    src-bin/requests/Address.cpp
    src-bin/requests/Answers.cpp
    src-bin/requests/Approvals.cpp
    src-bin/requests/Certificate.cpp
    src-bin/requests/Cookies.cpp
    src-bin/requests/Going.cpp
    src-bin/requests/NetworkPlace.cpp
    src-bin/requests/Pieces.cpp
    src-bin/requests/Proxy.cpp
    src-bin/requests/Ready.cpp
    src-bin/requests/RequestService.cpp
    src-bin/requests/SecretSearch.cpp
    src-bin/requests/Transfer.cpp
  )
  target_link_libraries(bineye_requests
    PUBLIC bineye_secrets bineye_running
    PRIVATE bineye_json_check CURL::libcurl OpenSSL::Crypto)
  if(WIN32)
    target_sources(bineye_requests PRIVATE src-bin/requests/ProxyWin.cpp)
    target_link_libraries(bineye_requests PRIVATE winhttp ws2_32)
    target_compile_definitions(bineye_requests PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN _WIN32_WINNT=0x0A00)
  elseif(APPLE)
    target_sources(bineye_requests PRIVATE src-bin/requests/ProxyMac.cpp)
    target_link_libraries(bineye_requests PRIVATE "-framework CFNetwork" "-framework CoreFoundation")
    # Apple clang looks in /usr/local/include before an -isystem folder: a Homebrew's headers there
    # aren't those of the libraries here
    set_target_properties(bineye_requests PROPERTIES NO_SYSTEM_FROM_IMPORTED ON)
  else()
    target_sources(bineye_requests PRIVATE src-bin/requests/ProxyLinux.cpp)
    target_link_libraries(bineye_requests PRIVATE PkgConfig::GIO)
  endif()
  target_sources(BinEye PRIVATE
    src-bin/bitsmixer/EngineValue.cpp
    src-bin/bitsmixer/RequestsBinding.cpp
  )
  target_link_libraries(BinEye PRIVATE bineye_requests)

  # The self-test page (BinEye --bm-selftest): the client, the script and what they import as ES
  # modules, built by Node's type stripping into the build folder and embedded; never in dist/, so
  # never on the web. The script lists the files, and one that changes configures again: it may
  # import another
  set(BM_PAGE_DIR "${CMAKE_BINARY_DIR}/bm-selftest")
  execute_process(
    COMMAND "${BM_NODE}" "${CMAKE_SOURCE_DIR}/scripts/bitsmixer/build-selftest-page.mjs" --list
    OUTPUT_VARIABLE _page_list OUTPUT_STRIP_TRAILING_WHITESPACE COMMAND_ERROR_IS_FATAL ANY)
  string(REGEX REPLACE "\r?\n" ";" _page_list "${_page_list}")
  set(BM_PAGE_SOURCES "")
  set(BM_PAGE_FILES "")
  foreach(rel IN LISTS _page_list)
    list(APPEND BM_PAGE_SOURCES "${CMAKE_SOURCE_DIR}/src-shared/typescript/${rel}")
    string(REGEX REPLACE "[.]ts$" ".js" rel "${rel}")
    list(APPEND BM_PAGE_FILES "${BM_PAGE_DIR}/${rel}")
  endforeach()
  set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS ${BM_PAGE_SOURCES})
  add_custom_command(
    OUTPUT ${BM_PAGE_FILES}
    COMMAND "${BM_NODE}" "${CMAKE_SOURCE_DIR}/scripts/bitsmixer/build-selftest-page.mjs" --out "${BM_PAGE_DIR}"
    DEPENDS ${BM_PAGE_SOURCES} "${CMAKE_SOURCE_DIR}/scripts/bitsmixer/build-selftest-page.mjs"
    COMMENT "Building BitsMixer's self-test page"
    VERBATIM)
  cmrc_add_resource_library(bm_selftest_res
    ALIAS bitsmixer::selftest
    NAMESPACE bmselftest
    WHENCE "${BM_PAGE_DIR}"
    ${BM_PAGE_FILES}
  )
  set_target_properties(bm_selftest_res PROPERTIES EXCLUDE_FROM_ALL TRUE)
  target_link_libraries(BinEye PRIVATE bitsmixer::selftest)
endif()

# On macOS, compile as Objective-C++ to use AppKit
if(APPLE)
  set_source_files_properties(
    src-bin/bineye.cpp
    src-bin/infrastructure/FileSystemBindings.cpp
    src-bin/infrastructure/ExternalUrlBindings.cpp
    src-bin/infrastructure/IconManager.cpp
    src-bin/infrastructure/SidebarWindow.cpp
    src-bin/infrastructure/WindowClose.cpp
    src-bin/infrastructure/WindowFront.cpp
    src-bin/infrastructure/WindowGeometry.cpp
    PROPERTIES
    COMPILE_FLAGS "-x objective-c++"
  )
  if(BINEYE_ENGINE)
    # The self-test hides its window with AppKit
    set_source_files_properties(src-bin/bitsmixer/SelfTest.cpp PROPERTIES COMPILE_FLAGS "-x objective-c++")
  endif()
endif()

# DevInfo is not needed for portable builds
if(NOT BUILD_PORTABLE)
  add_executable(DevInfo
      src-devinfo/devinfo.cpp
  )
endif()

target_link_libraries(BinEye
  PRIVATE
    bineye_lent
    webview::core
    fmt::fmt
    json-c::json-c
    httplib::httplib
    argparse::argparse
    assets::res
    icons::res
)

if(BINEYE_WARNINGS_AS_ERRORS AND NOT MSVC)
  foreach(target BinEye bineye_bm_engine bineye_agents bineye_requests)
    if(TARGET ${target})
      target_compile_options(${target} PRIVATE -Werror)
    endif()
  endforeach()
endif()

target_include_directories(BinEye PRIVATE
  ${CMAKE_BINARY_DIR}  # This is where cmrc.hpp is generated
  ${CMAKE_SOURCE_DIR}/src-bin
)

# Where the window opens (WindowPlacement.h: placeWindow's rules and window.json's records), and the
# sidebar's own window (SidebarRules.h: what may open it, and when it counts as open at the quit).
# Built only when asked for (`--target window-placement-tests`), never shipped
add_executable(window-placement-tests EXCLUDE_FROM_ALL
  src-bin/infrastructure/tests/window_placement_tests.cpp
  src-bin/infrastructure/SidebarRules.cpp
  src-bin/infrastructure/WindowPlacement.cpp
)
target_link_libraries(window-placement-tests PRIVATE json-c::json-c)

# The update check without a window: how a copy was installed (InstallKind.h), the request and its
# answers (UpdateRequest.h). Given an address it makes the one request and prints the result. Built
# only when asked for (`--target update-check-tests`), never shipped
add_executable(update-check-tests EXCLUDE_FROM_ALL
  src-bin/infrastructure/tests/update_check_tests.cpp
  src-bin/infrastructure/InstallKind.cpp
  src-bin/infrastructure/UpdateRequest.cpp
  ${BINEYE_UPDATE_REQUEST}
)
target_link_libraries(update-check-tests PRIVATE json-c::json-c)

# The AppImage's entry in the applications menu (MenuEntry.h), on folders of its own: built only when
# asked for (`--target menu-entry-tests`), never shipped
add_executable(menu-entry-tests EXCLUDE_FROM_ALL
  src-bin/infrastructure/tests/menu_entry_tests.cpp
  src-bin/infrastructure/AtomicFile.cpp
  src-bin/infrastructure/InstallKind.cpp
  src-bin/infrastructure/MenuEntry.cpp
)

# The compare of the storage route's token (SameSecret.h): built only when asked for
# (`--target same-secret-tests`), never shipped
add_executable(same-secret-tests EXCLUDE_FROM_ALL
  src-bin/infrastructure/tests/same_secret_tests.cpp)

# Light or dark, as storage.json has it (StoredAppearance.h): built only when asked for
# (`--target stored-appearance-tests`), never shipped
add_executable(stored-appearance-tests EXCLUDE_FROM_ALL
  src-bin/infrastructure/tests/stored_appearance_tests.cpp)

# What the clipboard has for the page's Paste command, and which answer counts (PasteKind.h): built
# only when asked for (`--target paste-kind-tests`), never shipped
add_executable(paste-kind-tests EXCLUDE_FROM_ALL
  src-bin/infrastructure/tests/paste_kind_tests.cpp)

# A whole file written, and why it couldn't be (FileWrite.h): built only when asked for
# (`--target file-write-tests`), never shipped
add_executable(file-write-tests EXCLUDE_FROM_ALL
  src-bin/infrastructure/tests/file_write_tests.cpp
  src-bin/infrastructure/AtomicFile.cpp
  src-bin/infrastructure/FileMark.cpp
  src-bin/infrastructure/FileWrite.cpp
)
target_compile_definitions(file-write-tests PRIVATE BM_SAVE_TARGET_TEST_HOOKS)

# The names the save dialogs give (SaveName.h): built only when asked for
# (`--target save-name-tests`), never shipped
add_executable(save-name-tests EXCLUDE_FROM_ALL
  src-bin/infrastructure/tests/save_name_tests.cpp
  src-bin/infrastructure/SaveName.cpp
)

# BitsMixer's link approvals and their key rule: built only when asked for
# (`--target bm-links-tests`), never shipped
add_executable(bm-links-tests EXCLUDE_FROM_ALL
  src-bin/bitsmixer/tests/links_tests.cpp
  src-bin/bitsmixer/Links.cpp
  src-bin/infrastructure/AtomicFile.cpp
)
target_link_libraries(bm-links-tests PRIVATE bineye_lent json-c::json-c)

# The dropped files a page asks the host for: which drag's, and whether they last. Built only when
# asked for (`--target bm-given-files-tests`), never shipped
add_executable(bm-given-files-tests EXCLUDE_FROM_ALL
  src-bin/bitsmixer/tests/given_files_tests.cpp
  src-bin/bitsmixer/Links.cpp
  src-bin/infrastructure/AtomicFile.cpp
)
target_link_libraries(bm-given-files-tests PRIVATE bineye_lent json-c::json-c)

# BitsMixer's working copies by owner (the id and the file's real path; the old names
# moved): built only when asked for (`--target bm-work-tests`), never shipped
add_executable(bm-work-tests EXCLUDE_FROM_ALL
  src-bin/bitsmixer/tests/work_tests.cpp
  src-bin/bitsmixer/WorkCopies.cpp
  src-bin/bitsmixer/Links.cpp
  src-bin/infrastructure/AtomicFile.cpp
)
target_link_libraries(bm-work-tests PRIVATE bineye_lent json-c::json-c)

# BitsMixer's chain library: its lock (Windows' sharing mode, POSIX's flock), the whole write, the
# revision check and Removed. Built only when asked for (`--target bm-library-tests`), never shipped.
# The file's JSON check is the engine's JSON reader (bineye/record/json_check.h), so it's built with
# the engine
if(BINEYE_ENGINE)
  add_executable(bm-library-tests EXCLUDE_FROM_ALL
    src-bin/bitsmixer/tests/library_tests.cpp
    src-bin/bitsmixer/Library.cpp
    src-bin/infrastructure/AtomicFile.cpp
    src-bin/infrastructure/FileLock.cpp
  )
  target_link_libraries(bm-library-tests PRIVATE json-c::json-c bineye_json_check)
  # The rules the page's Jest runs too (format/bitsmixer/library.test.ts)
  target_compile_definitions(bm-library-tests PRIVATE
    BM_LIBRARY_CASES="${CMAKE_SOURCE_DIR}/src-shared/typescript/format/bitsmixer/library-cases.json")
endif()

# A test build's pause between a chain library write's temp file and its rename
# (BINEYE_BM_LIBRARY_WRITE_DELAY_MS), so a window can be killed while it holds the lock. Off by
# default; never in a shipped build
option(BM_LIBRARY_TEST_HOOKS "BitsMixer: the chain library's test pause (test builds only)" OFF)
# A Release build can't carry it: refused here for a single-configuration build, and by the
# compiler (#error with NDEBUG, Library.cpp) for any Release configuration of a multi-configuration
# one. build-release.mjs configures with it OFF
if(BM_LIBRARY_TEST_HOOKS AND CMAKE_BUILD_TYPE MATCHES "^(Release|RelWithDebInfo|MinSizeRel)$")
  message(FATAL_ERROR "BM_LIBRARY_TEST_HOOKS is for test builds: a ${CMAKE_BUILD_TYPE} build can't carry it")
endif()
if(BM_LIBRARY_TEST_HOOKS)
  target_compile_definitions(BinEye PRIVATE BM_LIBRARY_TEST_HOOKS)
  if(TARGET bm-library-tests)
    target_compile_definitions(bm-library-tests PRIVATE BM_LIBRARY_TEST_HOOKS)
  endif()
endif()

# The secrets on this device: the file against ones written outside BinEye, the requests, and with
# arguments several windows and the computer's own system. Built only when asked for
# (`--target device-secrets-tests`), never shipped
if(BINEYE_ENGINE)
  add_executable(device-secrets-tests EXCLUDE_FROM_ALL
    src-bin/secrets/tests/device_secrets_tests.cpp
    ${BINEYE_SECRETS_SOURCES}
    src-bin/infrastructure/AtomicFile.cpp
    src-bin/infrastructure/FileLock.cpp
    src-bin/infrastructure/InstallKind.cpp
  )
  target_link_libraries(device-secrets-tests PRIVATE ${BINEYE_SECRETS_LIBRARIES})
  target_compile_definitions(device-secrets-tests PRIVATE
    DEVICE_SECRETS_FILES="${CMAKE_SOURCE_DIR}/src-bin/secrets/tests/files")
endif()

# The requests a user sends: against a server of the test's own on this computer, never another.
# Built only when asked for (`--target requests-tests`), run by src-bin/requests/tests/run.mjs, never
# shipped
if(BINEYE_ENGINE)
  add_executable(requests-tests EXCLUDE_FROM_ALL
    src-bin/requests/tests/requests_tests.cpp
    src-bin/requests/tests/test_certificates.cpp
    src-bin/infrastructure/AtomicFile.cpp
    src-bin/infrastructure/FileLock.cpp
    src-bin/infrastructure/InstallKind.cpp
  )
  target_link_libraries(requests-tests PRIVATE bineye_requests OpenSSL::Crypto)
  target_compile_definitions(requests-tests PRIVATE
    REQUESTS_IANA="${CMAKE_SOURCE_DIR}/src-shared/iana")
endif()

# A document's file open for writing has one writer: Windows' sharing mode, POSIX's
# flock. Built only when asked for (`--target bm-lock-tests`), never shipped
add_executable(bm-lock-tests EXCLUDE_FROM_ALL
  src-bin/bitsmixer/tests/lock_tests.cpp
  src-bin/bitsmixer/Process.cpp
)
target_link_libraries(bm-lock-tests PRIVATE bineye_lent)

# A page's start gives up what the page before it held: the host driven as a page
# does, its own engine (the test started with --engine). Built only when asked for
# (`--target bm-page-tests`), never shipped
if(BINEYE_ENGINE)
  add_executable(bm-page-tests EXCLUDE_FROM_ALL
    src-bin/bitsmixer/tests/page_tests.cpp
    src-bin/bitsmixer/EngineHost.cpp
    src-bin/bitsmixer/Library.cpp
    src-bin/infrastructure/AtomicFile.cpp
    src-bin/infrastructure/FileLock.cpp
    src-bin/infrastructure/FileMark.cpp
    src-bin/bitsmixer/Links.cpp
    src-bin/bitsmixer/WorkCopies.cpp
    src-bin/bitsmixer/Process.cpp
  )
  target_include_directories(bm-page-tests PRIVATE ${CMAKE_SOURCE_DIR}/src-bin)
  target_link_libraries(bm-page-tests PRIVATE bineye_lent bineye_bm_engine bineye_json_check json-c::json-c)

  # What a request reads from the engine before it's sent (EngineValue.h), from an engine of its own.
  # Built only when asked for (`--target bm-engine-value-tests`), never shipped
  add_executable(bm-engine-value-tests EXCLUDE_FROM_ALL
    src-bin/bitsmixer/tests/engine_value_tests.cpp
    src-bin/bitsmixer/EngineValue.cpp
    src-bin/bitsmixer/EngineHost.cpp
    src-bin/bitsmixer/Library.cpp
    src-bin/infrastructure/AtomicFile.cpp
    src-bin/infrastructure/FileLock.cpp
    src-bin/infrastructure/FileMark.cpp
    src-bin/bitsmixer/Links.cpp
    src-bin/bitsmixer/WorkCopies.cpp
    src-bin/bitsmixer/Process.cpp
  )
  target_include_directories(bm-engine-value-tests PRIVATE ${CMAKE_SOURCE_DIR}/src-bin)
  target_link_libraries(bm-engine-value-tests PRIVATE
    bineye_requests bineye_lent bineye_bm_engine bineye_json_check json-c::json-c)

  # A save target is never a file the engine reads (a picked input, a document), by any name of it:
  # the host driven as a page drives it, no engine started. Built only when asked for
  # (`--target bm-save-target-tests`), never shipped
  add_executable(bm-save-target-tests EXCLUDE_FROM_ALL
    src-bin/bitsmixer/tests/save_target_tests.cpp
    src-bin/bitsmixer/EngineHost.cpp
    src-bin/bitsmixer/Library.cpp
    src-bin/infrastructure/AtomicFile.cpp
    src-bin/infrastructure/FileLock.cpp
    src-bin/infrastructure/FileMark.cpp
    src-bin/bitsmixer/Links.cpp
    src-bin/bitsmixer/WorkCopies.cpp
    src-bin/bitsmixer/Process.cpp
  )
  target_include_directories(bm-save-target-tests PRIVATE ${CMAKE_SOURCE_DIR}/src-bin)
  target_link_libraries(bm-save-target-tests PRIVATE bineye_lent bineye_json_check json-c::json-c)
  target_compile_definitions(bm-save-target-tests PRIVATE BM_SAVE_TARGET_TEST_HOOKS)

  # The files of a drop on macOS, given to web views. Built only when asked for
  # (`--target bm-dropped-files-tests`), never shipped
  if(APPLE)
    add_executable(bm-dropped-files-tests EXCLUDE_FROM_ALL
      src-bin/bitsmixer/tests/dropped_files_tests.mm
      src-bin/bitsmixer/RouteSchemeMac.mm
      src-bin/bitsmixer/EngineHost.cpp
      src-bin/bitsmixer/Library.cpp
      src-bin/infrastructure/AtomicFile.cpp
      src-bin/infrastructure/FileLock.cpp
      src-bin/infrastructure/FileMark.cpp
      src-bin/bitsmixer/Links.cpp
      src-bin/bitsmixer/WorkCopies.cpp
      src-bin/bitsmixer/Process.cpp
    )
    target_include_directories(bm-dropped-files-tests PRIVATE ${CMAKE_SOURCE_DIR}/src-bin)
    target_link_libraries(bm-dropped-files-tests PRIVATE
      webview::core bineye_lent bineye_json_check json-c::json-c "-framework AppKit")
  endif()
endif()

if(NOT BUILD_PORTABLE)
  target_link_libraries(DevInfo
    PRIVATE
      fmt::fmt
  )

  target_include_directories(DevInfo PRIVATE
    ${CMAKE_SOURCE_DIR}/src-bin  # So we can include code from src-bin
  )
endif()

# Platform-specific dependencies
if(WIN32)
  # Note: WEBVIEW_STATIC removed to allow inline C API functions when using separate .cpp files

  if(NOT BUILD_PORTABLE)
    set_target_properties(DevInfo PROPERTIES
      WIN32_EXECUTABLE FALSE
    )
  endif()

  # 🚨 THIS IS WHAT FIXES THE CONSOLE WINDOW
  # tells linker to treat main() as entry point even in GUI subsystem
  target_link_options(BinEye PRIVATE "/ENTRY:mainCRTStartup")

  target_link_libraries(BinEye PRIVATE user32 ole32 oleaut32 uuid gdi32 winhttp)
  target_link_libraries(update-check-tests PRIVATE winhttp)
elseif(APPLE)
  # Configure Info.plist
  configure_file(
    "${CMAKE_SOURCE_DIR}/assets/Info.plist.in"
    "${CMAKE_BINARY_DIR}/Info.plist"
    @ONLY
  )

  set_target_properties(${PROJECT_NAME} PROPERTIES
      MACOSX_BUNDLE_BUNDLE_NAME "BinEye"
      MACOSX_BUNDLE_GUI_IDENTIFIER "io.lytrax.bineye"
      MACOSX_BUNDLE_ICON_FILE "app.icns"
      MACOSX_BUNDLE_INFO_PLIST "${CMAKE_BINARY_DIR}/Info.plist"
  )

  # Add app icon
  set_source_files_properties("${APP_ICONS_DIR}/app.icns"
                              PROPERTIES MACOSX_PACKAGE_LOCATION "Resources")
  target_sources(${PROJECT_NAME} PRIVATE "${APP_ICONS_DIR}/app.icns")

  # Add file type icon
  set_source_files_properties("${CMAKE_SOURCE_DIR}/assets/native-icons/wordsicon.icns"
                              PROPERTIES MACOSX_PACKAGE_LOCATION "Resources")
  target_sources(${PROJECT_NAME} PRIVATE "${CMAKE_SOURCE_DIR}/assets/native-icons/wordsicon.icns")

  # The license, the notice and the third-party notices in the app's Resources
  set_source_files_properties(${BINEYE_LEGAL_FILES} PROPERTIES MACOSX_PACKAGE_LOCATION "Resources")
  target_sources(${PROJECT_NAME} PRIVATE ${BINEYE_LEGAL_FILES})

  find_library(WEBKIT_LIBRARY WebKit REQUIRED)
  find_library(FOUNDATION_LIBRARY Foundation REQUIRED)
  find_library(APPKIT_LIBRARY AppKit REQUIRED)
  # UTType (the dialogs' allowedContentTypes, macOS 11+)
  find_library(UNIFORMTYPEIDENTIFIERS_LIBRARY UniformTypeIdentifiers REQUIRED)
  target_link_libraries(BinEye PRIVATE
    ${WEBKIT_LIBRARY} ${FOUNDATION_LIBRARY} ${APPKIT_LIBRARY} ${UNIFORMTYPEIDENTIFIERS_LIBRARY})
  target_link_libraries(update-check-tests PRIVATE ${FOUNDATION_LIBRARY})
elseif(UNIX)
  find_package(PkgConfig REQUIRED)
  # libsoup 3 (the update check's request) is WebKitGTK's own HTTP library: nothing new to install
  pkg_check_modules(GTK REQUIRED gtk+-3.0 webkit2gtk-4.1 libsoup-3.0)
  target_include_directories(BinEye PRIVATE ${GTK_INCLUDE_DIRS})
  target_link_libraries(BinEye PRIVATE ${GTK_LIBRARIES})
  target_include_directories(update-check-tests PRIVATE ${GTK_INCLUDE_DIRS})
  target_link_libraries(update-check-tests PRIVATE ${GTK_LIBRARIES} pthread)
endif()

# CPack configuration - only for Release builds (not portable)
if(CMAKE_BUILD_TYPE STREQUAL "Release" AND NOT BUILD_PORTABLE)
  # Install rules
  install(TARGETS BinEye
    RUNTIME DESTINATION bin
    BUNDLE DESTINATION .
  )

  # Install runtime dependencies (DLLs on Windows). vcpkg's manifest mode installs them into
  # <build>/vcpkg_installed (not VCPKG_ROOT/installed), and its applocal step copies them next to
  # the exe; a DLL found in neither fails the install (and so the installer and the MSIX).
  if(WIN32)
    install(CODE "set(_bineye_dll_dirs \"${VCPKG_INSTALLED_DIR}/${VCPKG_TARGET_TRIPLET}/bin\")")
    install(CODE [[
      file(GET_RUNTIME_DEPENDENCIES
        EXECUTABLES $<TARGET_FILE:BinEye>
        RESOLVED_DEPENDENCIES_VAR _r_deps
        UNRESOLVED_DEPENDENCIES_VAR _u_deps
        DIRECTORIES ${_bineye_dll_dirs} $<TARGET_FILE_DIR:BinEye>
        PRE_EXCLUDE_REGEXES "api-ms-" "ext-ms-"
        POST_EXCLUDE_REGEXES ".*system32/.*\\.dll"
      )
      if(_u_deps)
        message(FATAL_ERROR "BinEye.exe needs DLLs that weren't found: ${_u_deps}")
      endif()
      foreach(_file ${_r_deps})
        file(INSTALL
          DESTINATION "${CMAKE_INSTALL_PREFIX}/bin"
          TYPE SHARED_LIBRARY
          FOLLOW_SYMLINK_CHAIN
          FILES "${_file}"
        )
      endforeach()
    ]])
  endif()

  # CPack configuration for NSIS installer
  set(CPACK_PACKAGE_NAME "BinEye")
  set(CPACK_PACKAGE_VENDOR "Lytrax")
  set(CPACK_PACKAGE_DESCRIPTION_SUMMARY "Utilities to manipulate, view and analyze binary data")
  set(CPACK_PACKAGE_VERSION_MAJOR ${VERSION_MAJOR})
  set(CPACK_PACKAGE_VERSION_MINOR ${VERSION_MINOR})
  set(CPACK_PACKAGE_VERSION_PATCH ${VERSION_PATCH})
  # A string (NSIS's DisplayVersion in Apps & features): the full version
  set(CPACK_PACKAGE_VERSION "${BINEYE_VERSION}")
  set(CPACK_PACKAGE_INSTALL_DIRECTORY "BinEye")
  # The installer's notice: NOTICE.md as plain text, not the license's 660 lines, and where the
  # full text is. It stands on CPack's license page, which BinEye's own wording makes a page to read
  # and press Next on (the MUI_LICENSEPAGE_* defines below): the AGPL asks nobody to accept it to
  # use the program (section 9). UTF-8 with a BOM: without it, NSIS reads the text in the
  # system's code page (file(WRITE) on Windows writes the line ends as CRLF)
  set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${CMAKE_SOURCE_DIR}/NOTICE.md")
  file(READ "${CMAKE_SOURCE_DIR}/NOTICE.md" _notice)
  string(REPLACE "\r" "" _notice "${_notice}")
  string(REGEX REPLACE "(^|\n)#+ " "\\1" _notice "${_notice}")
  string(REPLACE "**" "" _notice "${_notice}")
  string(APPEND _notice "\nThe full text of the license is in LICENSE.txt, installed with BinEye "
    "beside BinEye.exe, with NOTICE.md and THIRD-PARTY-NOTICES.txt. BinEye also shows them "
    "in Settings, About.\n")
  string(ASCII 239 187 191 _bom)
  file(WRITE "${CMAKE_BINARY_DIR}/installer-notice.txt" "${_bom}${_notice}")
  set(CPACK_RESOURCE_FILE_LICENSE "${CMAKE_BINARY_DIR}/installer-notice.txt")
  set(CPACK_PACKAGE_FILE_NAME "BinEye-${BINEYE_VERSION}-${BINEYE_WIN_ARCH}-installer")

  # NSIS specific settings
  set(CPACK_GENERATOR "NSIS")
  set(CPACK_NSIS_DISPLAY_NAME "BinEye")
  set(CPACK_NSIS_PACKAGE_NAME "BinEye")
  set(CPACK_NSIS_MUI_ICON "${CMAKE_SOURCE_DIR}/assets/app-icons/app.ico")
  set(CPACK_NSIS_MUI_UNIICON "${CMAKE_SOURCE_DIR}/assets/app-icons/app.ico")
  set(CPACK_NSIS_INSTALLED_ICON_NAME "bin\\\\BinEye.exe")
  set(CPACK_NSIS_HELP_LINK "https://bineye.lytrax.io")
  set(CPACK_NSIS_URL_INFO_ABOUT "https://bineye.lytrax.io")
  set(CPACK_NSIS_CONTACT "https://bineye.lytrax.io")
  set(CPACK_NSIS_ENABLE_UNINSTALL_BEFORE_INSTALL ON)
  set(CPACK_NSIS_MODIFY_PATH OFF)

  # The arm64 installer refuses on a PC that cannot run the arm64 exe (x64, x86): the stub is
  # 32-bit and starts everywhere, so without this the install succeeds and the app then fails to
  # start. GetNativeSystemInfo says AMD64 to the emulated x86 stub on Windows on ARM, so the
  # PC's own architecture comes from the registry (HKLM\SYSTEM is not redirected), with
  # IsWow64Process2's native machine as a fallback - and its out-parameters must be *i buffers:
  # a *w one reads back empty under the emulation and an *h one faults it. IMAGE_FILE_MACHINE
  # ARM64 is 0xAA64. A silent run (/S) skips the message box (/SD) and quits all the same. The
  # x64 installer stays as is: its exe runs on ARM64 Windows under
  # emulation, as it has since the beginning.
  # The backslashes are doubled because CPack's generated config holds this text in quotes, where
  # CMake 4 refuses an unknown escape.
  if(BINEYE_ARCH STREQUAL "arm64")
    set(CPACK_NSIS_EXTRA_PREINSTALL_COMMANDS [[
      ReadRegStr $0 HKLM 'SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment' 'PROCESSOR_ARCHITECTURE'
      StrCmp $0 'ARM64' bineye_arm64_ok
      System::Call 'kernel32::IsWow64Process2(p -1, *i.r1, *i.r2)i.r3'
      IntOp $2 $2 & 0xFFFF
      StrCmp $2 43620 bineye_arm64_ok
        MessageBox MB_OK|MB_ICONSTOP 'BinEye for Windows on ARM (ARM64) cannot run on this PC - this PC does not run Windows on ARM. Get the version for it at https://bineye.lytrax.io/downloads/win64-installer' /SD IDOK
        Quit
      bineye_arm64_ok:
    ]])
  endif()

  # User-level install (no admin required), and the notice's page: nothing to accept. NSIS has its
  # own strings in the installer's language for the button (^NextBtn) and the line under the text
  # (^ClickNext)
  set(CPACK_NSIS_DEFINES "
    RequestExecutionLevel user
    InstallDir \\\"$LOCALAPPDATA\\\\BinEye\\\"
    !define MUI_PAGE_HEADER_TEXT \\\"About BinEye\\\"
    !define MUI_PAGE_HEADER_SUBTEXT \\\"BinEye is free software. What you make with it is yours.\\\"
    !define MUI_LICENSEPAGE_TEXT_TOP \\\"Press Page Down to see the rest.\\\"
    !define MUI_LICENSEPAGE_TEXT_BOTTOM \\\"$(^ClickNext)\\\"
    !define MUI_LICENSEPAGE_BUTTON \\\"$(^NextBtn)\\\"
  ")
  set(CPACK_PACKAGE_INSTALL_REGISTRY_KEY "BinEye")

  # Use better compression
  set(CPACK_NSIS_COMPRESSOR "/SOLID lzma")

  # Create desktop and Start Menu shortcuts
  set(CPACK_NSIS_CREATE_ICONS_EXTRA
    "CreateShortCut '$DESKTOP\\\\BinEye.lnk' '$INSTDIR\\\\bin\\\\BinEye.exe'
     CreateShortCut '$SMPROGRAMS\\\\$STARTMENU_FOLDER\\\\BinEye.lnk' '$INSTDIR\\\\bin\\\\BinEye.exe'"
  )
  # Delete the shortcuts. $STARTMENU_FOLDER is set only by the install wizard - in the
  # uninstaller it is empty, so the shortcuts and the folder are deleted under the folder name
  # recorded in the uninstall registry entry ($START_MENU, read at the top of the uninstall
  # section), and under "BinEye" again (the default it holds for a normal install), so neither
  # BinEye.lnk nor the empty "Start Menu\Programs\BinEye" is left behind. RMDir removes the
  # folder only when it is empty; CPack's own loop over the folder follows this.
  set(CPACK_NSIS_DELETE_ICONS_EXTRA
    "Delete '$DESKTOP\\\\BinEye.lnk'
     Delete '$SMPROGRAMS\\\\$START_MENU\\\\BinEye.lnk'
     Delete '$SMPROGRAMS\\\\BinEye\\\\BinEye.lnk'
     RMDir '$SMPROGRAMS\\\\$START_MENU'
     RMDir '$SMPROGRAMS\\\\BinEye'")

  # Install file type icon
  install(FILES "${CMAKE_SOURCE_DIR}/assets/native-icons/appicon.ico"
          DESTINATION bin)

  # The license, the notice and the third-party notices beside the exe (the MSIX copies bin too)
  install(FILES ${BINEYE_LEGAL_FILES} DESTINATION bin)

  # The VC++ runtime DLLs (msvcp140, vcruntime140, ...) next to the exe: a Windows without the
  # VC++ redistributable has none of them (the exe fails with STATUS_DLL_NOT_FOUND). The module
  # picks them per target architecture, so a cross build gets the arm64 ones.
  if(WIN32)
    set(CMAKE_INSTALL_SYSTEM_RUNTIME_DESTINATION bin)
    include(InstallRequiredSystemLibraries)
    message(STATUS "VC runtime for the installer: ${CMAKE_INSTALL_SYSTEM_RUNTIME_LIBS}")
  endif()

  # Register .bineye file association
  set(CPACK_NSIS_EXTRA_INSTALL_COMMANDS "
    WriteRegStr HKCU 'Software\\\\Classes\\\\.bineye' '' 'BinEye.File'
    WriteRegStr HKCU 'Software\\\\Classes\\\\BinEye.File' '' 'BinEye File'
    WriteRegStr HKCU 'Software\\\\Classes\\\\BinEye.File\\\\DefaultIcon' '' '$INSTDIR\\\\bin\\\\appicon.ico'
    WriteRegStr HKCU 'Software\\\\Classes\\\\BinEye.File\\\\shell\\\\open\\\\command' '' '\\\"$INSTDIR\\\\bin\\\\BinEye.exe\\\" \\\"%1\\\"'
    System::Call 'shell32.dll::SHChangeNotify(i, i, i, i) v (0x08000000, 0, 0, 0)'
  ")

  # Unregister .bineye file association, and delete the debug.log the app writes next to the exe
  # after the install: it is not in the uninstaller's file list, and the install folder would stay
  # behind for it. With it gone, CPack's own RMDir of bin and $INSTDIR
  # (which follow) remove the folders. %APPDATA%\BinEye\storage.json - the session and the
  # settings - stays, as the docs say (docs/en/setup/windows-install.md).
  #
  # The registry keys CPack itself does not clean: its NSIS template writes
  # the install dir to HKCU\Software\Lytrax\BinEye (Software\@VENDOR@\@REGISTRY_KEY@), deletes
  # that key on uninstall but leaves the empty "Lytrax" parent - /ifempty removes the parent
  # only when nothing else lives under it, so other Lytrax software is untouched. These run
  # before CPack's own DeleteRegKey of the same subkey, which then does nothing.
  set(CPACK_NSIS_EXTRA_UNINSTALL_COMMANDS "
    DeleteRegKey HKCU 'Software\\\\Classes\\\\.bineye'
    DeleteRegKey HKCU 'Software\\\\Classes\\\\BinEye.File'
    Delete '$INSTDIR\\\\bin\\\\debug.log'
    DeleteRegKey HKCU 'Software\\\\Lytrax\\\\BinEye'
    DeleteRegKey /ifempty HKCU 'Software\\\\Lytrax'
    System::Call 'shell32.dll::SHChangeNotify(i, i, i, i) v (0x08000000, 0, 0, 0)'
  ")

  # CPack's script uninstalls the old version as it starts, and has no place for a command before
  # that. So its template, with two calls of ours put in: the version installed is looked at first,
  # and the folder the user chose just before it is written to
  if(WIN32)
    set(_nsis_folder "${CMAKE_BINARY_DIR}/nsis")
    # NSIS finds no file by a path with slashes
    file(TO_NATIVE_PATH "${CMAKE_SOURCE_DIR}/assets/installer-in-use.nsh" _nsis_in_use)
    file(READ "${CMAKE_ROOT}/Modules/Internal/CPack/NSIS.template.in" _nsis)
    string(REPLACE "\r" "" _nsis "${_nsis}")
    set(_nsis_before "${_nsis}")
    string(REPLACE "\nFunction .onInit\n"
      "\n!include \"${_nsis_in_use}\"\nFunction .onInit\n  Call BinEyeCheckInstalled\n"
      _nsis "${_nsis}")
    string(LENGTH "${_nsis_before}" _before)
    string(LENGTH "${_nsis}" _with_first)
    string(REPLACE "\n  @CPACK_NSIS_EXTRA_PREINSTALL_COMMANDS@\n"
      "\n  @CPACK_NSIS_EXTRA_PREINSTALL_COMMANDS@\n  Push $INSTDIR\n  Call BinEyeUntilFree\n"
      _nsis "${_nsis}")
    string(LENGTH "${_nsis}" _with_both)
    if(_with_first EQUAL _before OR _with_both EQUAL _with_first)
      message(FATAL_ERROR "CPack's NSIS template has changed: the installer's look at whether "
        "BinEye runs (assets/installer-in-use.nsh) has no place in it")
    endif()
    file(WRITE "${_nsis_folder}/NSIS.template.in" "${_nsis}")
    list(APPEND CMAKE_MODULE_PATH "${_nsis_folder}")
  endif()
  include(CPack)

  # Configure AppxManifest.xml
  configure_file(
    "${CMAKE_SOURCE_DIR}/assets/AppxManifest.xml.in"
    "${CMAKE_BINARY_DIR}/AppxManifest.xml"
    @ONLY
  )

  # The VC runtime the MSIX carries: VCToolsRedistDir is set by the VS developer environment
  # (vcvars), the folder under it is named after the target architecture and the toolset:
  # Microsoft.VC145.CRT for VS 18's v145 (the runtime of the toolset that built the exe; the newest
  # when there are several, VC145 when there is none). The app imports vcruntime140 and msvcp140 on
  # both architectures, and vcruntime140_1 additionally on x64; the arm64 folder has all three
  # (its vcruntime140_1 is Microsoft's ARM64X hybrid), so every architecture copies the same set.
  file(TO_CMAKE_PATH "$ENV{VCToolsRedistDir}" BINEYE_VC_REDIST_DIR)
  file(GLOB BINEYE_VC_CRT_DIRS LIST_DIRECTORIES true
    "${BINEYE_VC_REDIST_DIR}/${BINEYE_ARCH}/Microsoft.VC*.CRT")
  if(BINEYE_VC_CRT_DIRS)
    list(SORT BINEYE_VC_CRT_DIRS COMPARE NATURAL ORDER DESCENDING)
    list(GET BINEYE_VC_CRT_DIRS 0 BINEYE_VC_CRT_DIR)
  else()
    set(BINEYE_VC_CRT_DIR "${BINEYE_VC_REDIST_DIR}/${BINEYE_ARCH}/Microsoft.VC145.CRT")
  endif()

  # Add custom target to create MSIX package
  # Note: Requires makeappx.exe from Windows SDK (comes with Visual Studio)
  add_custom_target(msix
    COMMAND ${CMAKE_COMMAND} -E echo "Creating MSIX package..."
    # Run install first to staging directory
    COMMAND ${CMAKE_COMMAND} --install "${CMAKE_BINARY_DIR}" --prefix "${CMAKE_BINARY_DIR}/msix-stage" --config $<CONFIG>
    # Create MSIX directory structure
    COMMAND ${CMAKE_COMMAND} -E make_directory "${CMAKE_BINARY_DIR}/msix"
    # Copy installed files to MSIX root
    COMMAND ${CMAKE_COMMAND} -E copy_directory "${CMAKE_BINARY_DIR}/msix-stage/bin" "${CMAKE_BINARY_DIR}/msix"
    COMMAND ${CMAKE_COMMAND} -E copy "${CMAKE_BINARY_DIR}/AppxManifest.xml" "${CMAKE_BINARY_DIR}/msix/AppxManifest.xml"
    # Copy VC Runtime DLLs to MSIX package (avoids vcredist dependency). A missing DLL fails the
    # target: the package doesn't start without them
    COMMAND ${CMAKE_COMMAND} -E copy_if_different "${BINEYE_VC_CRT_DIR}/msvcp140.dll" "${CMAKE_BINARY_DIR}/msix/"
    COMMAND ${CMAKE_COMMAND} -E copy_if_different "${BINEYE_VC_CRT_DIR}/vcruntime140.dll" "${CMAKE_BINARY_DIR}/msix/"
    COMMAND ${CMAKE_COMMAND} -E copy_if_different "${BINEYE_VC_CRT_DIR}/vcruntime140_1.dll" "${CMAKE_BINARY_DIR}/msix/"
    # Copy the MSIX assets: every name and pixel size lives in the generated folder, produced
    # by scripts/generate-msix-assets.mjs from src-app/assets/appicon.svg (committed, so the
    # CMake build needs no Node). The file names carry the scale-/targetsize-qualifiers and
    # MakePri indexes them from here.
    COMMAND ${CMAKE_COMMAND} -E copy_directory "${CMAKE_SOURCE_DIR}/assets/msix" "${CMAKE_BINARY_DIR}/msix/Assets"
    # Generate resources.pri using the config from assets folder
    # To generate a PRI config xml use: COMMAND MakePri.exe createconfig /cf "${CMAKE_SOURCE_DIR}/assets/priconfig.xml" /dq en-us /o
    COMMAND MakePri.exe new /pr "${CMAKE_BINARY_DIR}/msix" /cf "${CMAKE_SOURCE_DIR}/assets/priconfig.xml" /of "${CMAKE_BINARY_DIR}/msix/resources.pri" /o
    # Package using makeappx (part of Windows SDK)
    COMMAND makeappx.exe pack /d "${CMAKE_BINARY_DIR}/msix" /p "${CMAKE_BINARY_DIR}/BinEye-${BINEYE_VERSION}-${BINEYE_WIN_ARCH}.msix" /o
    # Cleanup staging
    COMMAND ${CMAKE_COMMAND} -E rm -rf "${CMAKE_BINARY_DIR}/msix-stage"
    COMMENT "Building MSIX package"
    VERBATIM
  )
endif()
