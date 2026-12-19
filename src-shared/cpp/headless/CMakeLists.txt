# BinEye's own TypeScript run without a page (src-shared/typescript/headless), in QuickJS beside
# BitsMixer's engine: the library bineye-cli and the app's `--mcp` both link. The folder that adds
# this one has added src-shared/cpp before it.
#
# The script's bundle needs Node and the repository's node_modules. BINEYE_HEADLESS_SCRIPT is one
# made elsewhere (scripts/cli/build-script.mjs, its reference.json and guides.json beside it), for
# a machine without node_modules.
get_filename_component(HEADLESS_REPO "${CMAKE_CURRENT_LIST_DIR}/../../.." ABSOLUTE)

find_package(qjs CONFIG REQUIRED)
find_package(CMakeRC CONFIG REQUIRED)

set(BINEYE_HEADLESS_SCRIPT "" CACHE FILEPATH "The script's bundle, made elsewhere")
set(HEADLESS_DIR "${CMAKE_CURRENT_BINARY_DIR}/script")
set(HEADLESS_SCRIPT "${HEADLESS_DIR}/cli.js")
# The reference pages and the guides, for `ops --id` and the MCP server: apart from the script,
# which every start compiles
set(HEADLESS_REFERENCE "${HEADLESS_DIR}/reference.json")
set(HEADLESS_GUIDES "${HEADLESS_DIR}/guides.json")
if(BINEYE_HEADLESS_SCRIPT)
  get_filename_component(HEADLESS_GIVEN_DIR "${BINEYE_HEADLESS_SCRIPT}" DIRECTORY)
  configure_file("${BINEYE_HEADLESS_SCRIPT}" "${HEADLESS_SCRIPT}" COPYONLY)
  configure_file("${HEADLESS_GIVEN_DIR}/reference.json" "${HEADLESS_REFERENCE}" COPYONLY)
  configure_file("${HEADLESS_GIVEN_DIR}/guides.json" "${HEADLESS_GUIDES}" COPYONLY)
else()
  # The ops' JSON by folder, so that a new op is seen; the script names its other sources itself
  file(GLOB_RECURSE HEADLESS_OPS_JSON CONFIGURE_DEPENDS "${HEADLESS_REPO}/src-shared/ops/*.json")
  add_custom_command(
    OUTPUT "${HEADLESS_SCRIPT}" "${HEADLESS_REFERENCE}" "${HEADLESS_GUIDES}"
    COMMAND "${BM_NODE}" "${HEADLESS_REPO}/scripts/cli/build-script.mjs" --out "${HEADLESS_SCRIPT}"
            --reference "${HEADLESS_REFERENCE}" --guides "${HEADLESS_GUIDES}"
            --depfile "${HEADLESS_SCRIPT}.d"
    DEPENDS ${HEADLESS_OPS_JSON} "${HEADLESS_REPO}/scripts/cli/build-script.mjs"
            "${HEADLESS_REPO}/tsconfig.json"
    DEPFILE "${HEADLESS_SCRIPT}.d"
    WORKING_DIRECTORY "${HEADLESS_REPO}"
    COMMENT "Bundling the script the command-line program and the agents' server run"
    VERBATIM)
endif()
cmrc_add_resource_library(bineye_headless_script NAMESPACE bineye_headless
  WHENCE "${HEADLESS_DIR}" "${HEADLESS_SCRIPT}" "${HEADLESS_REFERENCE}" "${HEADLESS_GUIDES}")

if(NOT TARGET bineye_running)
  add_subdirectory("${CMAKE_CURRENT_LIST_DIR}/../running" running)
endif()

add_library(bineye_headless STATIC folders.cpp folders.h launch.cpp launch.h output_file.cpp output_file.h paths.h
  run_script.cpp run_script.h script_host.cpp script_host.h)
bineye_cpp_settings(bineye_headless)
target_include_directories(bineye_headless PUBLIC "${CMAKE_CURRENT_LIST_DIR}")
target_link_libraries(bineye_headless PUBLIC bm_engine_session bineye_running qjs bineye_headless_script)
