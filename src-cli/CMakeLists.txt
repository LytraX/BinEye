# bineye-cli: BinEye's command-line program. BitsMixer's engine (src-shared/cpp) and BinEye's own
# TypeScript (src-shared/typescript/headless), run in QuickJS; no window, webview or GTK.
#
# Built on its own, never by the app's build:
#   cmake -S src-cli -B <dir> -G Ninja -DCMAKE_BUILD_TYPE=Release
#         -DCMAKE_TOOLCHAIN_FILE=<vcpkg>/scripts/buildsystems/vcpkg.cmake
#         [-DVCPKG_TARGET_TRIPLET=<triplet>] [-DBM_NODE=<node>] [-DBINEYE_CLI_SCRIPT=<cli.js>]
# It needs Node for the op table and the script's bundle, and the repository's node_modules for the
# bundle. BINEYE_CLI_SCRIPT is a bundle made elsewhere (scripts/cli/build-script.mjs), for a machine
# without node_modules.
cmake_minimum_required(VERSION 3.21)

get_filename_component(CLI_REPO "${CMAKE_CURRENT_LIST_DIR}/.." ABSOLUTE)

include("${CLI_REPO}/cmake/BinEyeMacOS.cmake")
set(CMAKE_OSX_DEPLOYMENT_TARGET "${BINEYE_MACOS_DEPLOYMENT_TARGET}" CACHE STRING
  "The oldest macOS supported (cmake/BinEyeMacOS.cmake)" FORCE)

# Before project(): vcpkg installs the manifest's features when the toolchain runs there
set(VCPKG_MANIFEST_DIR "${CLI_REPO}" CACHE PATH "The vcpkg manifest (the repository's)")
set(VCPKG_MANIFEST_FEATURES "engine;cli" CACHE STRING "The vcpkg features")
# c4core's port leaves out Windows on ARM64 though it builds there (see the root CMakeLists.txt)
if(VCPKG_TARGET_TRIPLET MATCHES "^arm64-windows"
   AND NOT "--allow-unsupported" IN_LIST VCPKG_INSTALL_OPTIONS)
  list(APPEND VCPKG_INSTALL_OPTIONS --allow-unsupported)
endif()

project(BinEyeCli LANGUAGES C CXX)

if(MSVC AND VCPKG_TARGET_TRIPLET MATCHES "-static$")
  set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
endif()

add_subdirectory("${CLI_REPO}/src-shared/cpp" shared-cpp)

find_package(qjs CONFIG REQUIRED)
find_package(CMakeRC CONFIG REQUIRED)

set(BINEYE_CLI_SCRIPT "" CACHE FILEPATH "The script's bundle, made elsewhere")
set(CLI_SCRIPT_DIR "${CMAKE_CURRENT_BINARY_DIR}/script")
set(CLI_SCRIPT "${CLI_SCRIPT_DIR}/cli.js")
if(BINEYE_CLI_SCRIPT)
  configure_file("${BINEYE_CLI_SCRIPT}" "${CLI_SCRIPT}" COPYONLY)
else()
  file(GLOB_RECURSE CLI_SCRIPT_SOURCES CONFIGURE_DEPENDS
    "${CLI_REPO}/src-shared/typescript/*.ts"
    "${CLI_REPO}/src-shared/ops/*.json"
    "${CLI_REPO}/src-app/features/tools/words/*.ts"
    "${CLI_REPO}/src-app/utils/*.ts")
  add_custom_command(
    OUTPUT "${CLI_SCRIPT}"
    COMMAND "${BM_NODE}" "${CLI_REPO}/scripts/cli/build-script.mjs" --out "${CLI_SCRIPT}"
    DEPENDS ${CLI_SCRIPT_SOURCES} "${CLI_REPO}/scripts/cli/build-script.mjs"
    WORKING_DIRECTORY "${CLI_REPO}"
    COMMENT "Bundling the command-line program's script"
    VERBATIM)
endif()
cmrc_add_resource_library(bineye_cli_script NAMESPACE bineye_cli WHENCE "${CLI_SCRIPT_DIR}"
  "${CLI_SCRIPT}")

add_executable(bineye-cli main.cpp script_host.cpp script_host.h)
bineye_cpp_settings(bineye-cli)
target_link_libraries(bineye-cli PRIVATE bm_engine_session qjs bineye_cli_script)
if(WIN32)
  # As much as the other systems give a program's first thread: the script may use half of it
  target_link_options(bineye-cli PRIVATE /STACK:8388608)
endif()
