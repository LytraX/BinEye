# bineye-cli: BinEye's command-line program. BinEye's own TypeScript beside BitsMixer's engine, the
# library src-shared/cpp/headless; no window, webview or GTK.
#
# Built on its own, never by the app's build, with the presets beside this file
# (docs/en/setup/development.md, "The command-line program"). It needs Node for the op table and the
# script's bundle, and the repository's node_modules for the bundle (or BINEYE_HEADLESS_SCRIPT:
# src-shared/cpp/headless/CMakeLists.txt).
cmake_minimum_required(VERSION 3.21)

get_filename_component(CLI_REPO "${CMAKE_CURRENT_LIST_DIR}/.." ABSOLUTE)

include("${CLI_REPO}/cmake/BinEyeMacOS.cmake")
set(CMAKE_OSX_DEPLOYMENT_TARGET "${BINEYE_MACOS_DEPLOYMENT_TARGET}" CACHE STRING
  "The oldest macOS supported (cmake/BinEyeMacOS.cmake)" FORCE)

# Before project(): vcpkg installs the manifest's features when the toolchain runs there
set(VCPKG_MANIFEST_DIR "${CLI_REPO}" CACHE PATH "The vcpkg manifest (the repository's)")
set(VCPKG_MANIFEST_FEATURES "engine;headless" CACHE STRING "The vcpkg features")
# c4core's port leaves out Windows on ARM64 though it builds there (see the root CMakeLists.txt)
if(VCPKG_TARGET_TRIPLET MATCHES "^arm64-windows"
   AND NOT "--allow-unsupported" IN_LIST VCPKG_INSTALL_OPTIONS)
  list(APPEND VCPKG_INSTALL_OPTIONS --allow-unsupported)
endif()

project(BinEyeCli LANGUAGES C CXX)

include("${CLI_REPO}/cmake/BinEyeVersion.cmake")
bineye_read_version("${CLI_REPO}/package.json")
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${CLI_REPO}/package.json")

if(MSVC AND VCPKG_TARGET_TRIPLET MATCHES "-static$")
  set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
endif()

add_subdirectory("${CLI_REPO}/src-shared/cpp" shared-cpp)

add_subdirectory("${CLI_REPO}/src-shared/cpp/headless" shared-headless)

# The secrets kept on this computer, read only: the app's own sources, C++17 as they are there
set(CLI_SECRETS "${CLI_REPO}/src-bin/secrets")
add_library(bineye_read_stores STATIC
  "${CLI_SECRETS}/DeviceSecrets.cpp"
  "${CLI_SECRETS}/ReadStores.cpp"
  "${CLI_SECRETS}/SecretsFile.cpp"
  "${CLI_REPO}/src-bin/infrastructure/AtomicFile.cpp"
  "${CLI_REPO}/src-bin/infrastructure/FileLock.cpp"
)
target_compile_features(bineye_read_stores PRIVATE cxx_std_17)
set_target_properties(bineye_read_stores PROPERTIES CXX_EXTENSIONS OFF)
target_link_libraries(bineye_read_stores PUBLIC bineye_secrets bineye_running)
if(WIN32)
  target_sources(bineye_read_stores PRIVATE "${CLI_SECRETS}/SystemKeyWin.cpp")
  target_link_libraries(bineye_read_stores PRIVATE crypt32)
elseif(APPLE)
  target_sources(bineye_read_stores PRIVATE "${CLI_SECRETS}/SystemKeyMac.cpp")
  target_link_libraries(bineye_read_stores PRIVATE "-framework Security" "-framework CoreFoundation")
else()
  # GLib's headers alone: the library is looked for while the program runs
  find_package(PkgConfig REQUIRED)
  pkg_check_modules(GIO REQUIRED gio-2.0)
  target_sources(bineye_read_stores PRIVATE "${CLI_SECRETS}/SystemKeyLinux.cpp")
  target_include_directories(bineye_read_stores SYSTEM PRIVATE ${GIO_INCLUDE_DIRS})
  target_compile_definitions(bineye_read_stores PRIVATE BINEYE_GIO_AT_RUN_TIME)
  target_link_libraries(bineye_read_stores PRIVATE ${CMAKE_DL_LIBS})
endif()

add_executable(bineye-cli main.cpp)
bineye_cpp_settings(bineye-cli)
target_link_libraries(bineye-cli PRIVATE bineye_headless bineye_read_stores)
if(WIN32)
  configure_file("${CLI_REPO}/src-bin/version.rc.in" "${CMAKE_CURRENT_BINARY_DIR}/version.rc" @ONLY)
  target_sources(bineye-cli PRIVATE bineye-cli.rc)
  target_include_directories(bineye-cli PRIVATE "${CMAKE_CURRENT_BINARY_DIR}")
elseif(CMAKE_SYSTEM_NAME STREQUAL "Linux")
  # A container or a server may have neither library; only glibc stays the system's
  target_link_options(bineye-cli PRIVATE -static-libstdc++ -static-libgcc)
endif()

# This computer's secrets as the program reads them, and that a server for an agent can't. Built only
# when asked for (`--target read-stores-tests`), never shipped
add_executable(read-stores-tests EXCLUDE_FROM_ALL tests/read_stores_tests.cpp)
bineye_cpp_settings(read-stores-tests)
target_link_libraries(read-stores-tests PRIVATE bineye_headless bineye_read_stores)
target_compile_definitions(read-stores-tests PRIVATE
  DEVICE_SECRETS_FILES="${CLI_SECRETS}/tests/files")
