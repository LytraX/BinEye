# The oldest macOS BinEye runs on: the single source for the app (CMAKE_OSX_DEPLOYMENT_TARGET, set
# in CMakeLists.txt before project()), the vcpkg ports (the overlay triplets in triplets/) and
# LSMinimumSystemVersion in Info.plist. build.yml checks the binaries' minos against it.
# Included by the triplets too, so it only sets a variable.
set(BINEYE_MACOS_DEPLOYMENT_TARGET 12.0)
