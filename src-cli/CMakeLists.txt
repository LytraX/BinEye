# bineye-cli: BinEye's command-line program. BitsMixer's engine (src-shared/cpp) and BinEye's own
# TypeScript (src-shared/typescript/headless), run in QuickJS; no window, webview or GTK.
#
# Built on its own, never by the app's build, with the presets beside this file
# (docs/en/setup/development.md, "The command-line program"). It needs Node for the op table and the
# script's bundle, and the repository's node_modules for the bundle. BINEYE_CLI_SCRIPT is a bundle
# made elsewhere (scripts/cli/build-script.mjs), for a machine without node_modules.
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
# The reference pages and the guides, for `ops --id` and the MCP server: apart from the script,
# which every start compiles
set(CLI_REFERENCE "${CLI_SCRIPT_DIR}/reference.json")
set(CLI_GUIDES "${CLI_SCRIPT_DIR}/guides.json")
if(BINEYE_CLI_SCRIPT)
  get_filename_component(CLI_GIVEN_DIR "${BINEYE_CLI_SCRIPT}" DIRECTORY)
  configure_file("${BINEYE_CLI_SCRIPT}" "${CLI_SCRIPT}" COPYONLY)
  configure_file("${CLI_GIVEN_DIR}/reference.json" "${CLI_REFERENCE}" COPYONLY)
  configure_file("${CLI_GIVEN_DIR}/guides.json" "${CLI_GUIDES}" COPYONLY)
else()
  # The ops' JSON by folder, so that a new op is seen; the script names its other sources itself
  file(GLOB_RECURSE CLI_OPS_JSON CONFIGURE_DEPENDS "${CLI_REPO}/src-shared/ops/*.json")
  add_custom_command(
    OUTPUT "${CLI_SCRIPT}" "${CLI_REFERENCE}" "${CLI_GUIDES}"
    COMMAND "${BM_NODE}" "${CLI_REPO}/scripts/cli/build-script.mjs" --out "${CLI_SCRIPT}"
            --reference "${CLI_REFERENCE}" --guides "${CLI_GUIDES}" --depfile "${CLI_SCRIPT}.d"
    DEPENDS ${CLI_OPS_JSON} "${CLI_REPO}/scripts/cli/build-script.mjs" "${CLI_REPO}/tsconfig.json"
    DEPFILE "${CLI_SCRIPT}.d"
    WORKING_DIRECTORY "${CLI_REPO}"
    COMMENT "Bundling the command-line program's script"
    VERBATIM)
endif()
cmrc_add_resource_library(bineye_cli_script NAMESPACE bineye_cli WHENCE "${CLI_SCRIPT_DIR}"
  "${CLI_SCRIPT}" "${CLI_REFERENCE}" "${CLI_GUIDES}")

add_executable(bineye-cli main.cpp folders.cpp folders.h output_file.cpp output_file.h paths.h
               script_host.cpp script_host.h)
bineye_cpp_settings(bineye-cli)
target_link_libraries(bineye-cli PRIVATE bm_engine_session qjs bineye_cli_script)
if(WIN32)
  # kThreadStack in script_host.h
  target_link_options(bineye-cli PRIVATE /STACK:67108864)
endif()
