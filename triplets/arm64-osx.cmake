# vcpkg's arm64-osx, built for the oldest macOS BinEye supports (cmake/BinEyeMacOS.cmake) instead
# of the SDK's own version. vcpkg-configuration.json makes this folder an overlay.
set(VCPKG_TARGET_ARCHITECTURE arm64)
set(VCPKG_CRT_LINKAGE dynamic)
set(VCPKG_LIBRARY_LINKAGE static)

set(VCPKG_CMAKE_SYSTEM_NAME Darwin)
set(VCPKG_OSX_ARCHITECTURES arm64)

get_filename_component(_bineye_macos "${CMAKE_CURRENT_LIST_DIR}/../cmake/BinEyeMacOS.cmake" ABSOLUTE)
include("${_bineye_macos}")
set(VCPKG_OSX_DEPLOYMENT_TARGET "${BINEYE_MACOS_DEPLOYMENT_TARGET}")
# The packages' ABI hash covers this file but not what it includes
set(VCPKG_HASH_ADDITIONAL_FILES "${_bineye_macos}")
