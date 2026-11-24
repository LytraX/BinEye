# BinEye's shared C++ (bineye/) and BitsMixer's engine (bitsmixer/), docs/en/architecture/
# bitsmixer/ENGINE.md ("Layout and namespaces").
#
# Built two ways:
# - from the root CMakeLists.txt, behind BINEYE_ENGINE;
# - on its own, for the engine's tests, the fuzz targets and WebAssembly:
#     cmake -S src-shared/cpp -B <dir> -G Ninja -DCMAKE_BUILD_TYPE=Release
#           -DCMAKE_TOOLCHAIN_FILE=<vcpkg>/scripts/buildsystems/vcpkg.cmake [-DBM_NODE=<node>]
#   It uses the repo's vcpkg.json with its "engine" feature.
cmake_minimum_required(VERSION 3.21)

get_filename_component(BM_REPO "${CMAKE_CURRENT_LIST_DIR}/../.." ABSOLUTE)

if(CMAKE_SOURCE_DIR STREQUAL CMAKE_CURRENT_SOURCE_DIR)
  # On its own: the repo's manifest, with the engine's feature only
  if(NOT DEFINED VCPKG_MANIFEST_DIR)
    set(VCPKG_MANIFEST_DIR "${BM_REPO}" CACHE PATH "The vcpkg manifest (the repo's)")
  endif()
  set(VCPKG_MANIFEST_FEATURES "engine" CACHE STRING "The vcpkg features")
  set(VCPKG_OVERLAY_TRIPLETS "${CMAKE_CURRENT_LIST_DIR}/triplets" CACHE STRING "")
  project(BinEyeEngine LANGUAGES C CXX)
  set(BM_STANDALONE ON)
  # The executables at the build folder's top, as the scripts expect them (test-engine.mjs,
  # build-engine.mjs's stamp, the size report)
  set(CMAKE_RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}")
else()
  set(BM_STANDALONE OFF)
  # The root project is C++ only; vcpkg's C packages (blake3) ask for C compile features
  enable_language(C)
endif()

add_subdirectory(bitsmixer)
