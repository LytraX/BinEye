# BinEye's shared C++ (bineye/, the library bineye_shared) and BitsMixer's engine (bitsmixer/, its
# libraries linking bineye_shared): docs/en/architecture/bitsmixer/ENGINE.md, "Layout and
# namespaces".
#
# Built two ways:
# - from the root CMakeLists.txt, behind BINEYE_ENGINE;
# - on its own, for the engine's tests, the fuzz targets and WebAssembly
#   (scripts/bitsmixer/build-engine.mjs):
#     cmake -S src-shared/cpp -B <dir> -G Ninja -DCMAKE_BUILD_TYPE=Release
#           -DCMAKE_TOOLCHAIN_FILE=<vcpkg>/scripts/buildsystems/vcpkg.cmake [-DBM_NODE=<node>]
#   It uses the repo's vcpkg.json with its "engine" feature, the ports in vcpkg-ports/ (the
#   trimmed OpenSSL, vcpkg-configuration.json) and the triplets in triplets/.
cmake_minimum_required(VERSION 3.21)

get_filename_component(BM_REPO "${CMAKE_CURRENT_LIST_DIR}/../.." ABSOLUTE)

option(BM_CACHE_DEBUG_PATHS "Use compiler debug information that can be cached" OFF)
if(BM_CACHE_DEBUG_PATHS AND POLICY CMP0141)
  cmake_policy(SET CMP0141 NEW)
  set(CMAKE_MSVC_DEBUG_INFORMATION_FORMAT "$<$<CONFIG:Debug,RelWithDebInfo>:Embedded>")
endif()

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

option(BINEYE_WARNINGS_AS_ERRORS "Fail on a warning in BinEye's own C++ (GCC and Clang)" OFF)
option(BM_ENGINE_FUZZ "Build the libFuzzer + AddressSanitizer targets (clang or MSVC)" OFF)
# The test runner and both libraries under a sanitizer (clang or gcc): thread or address
set(BM_SANITIZE "" CACHE STRING "Build the engine and its tests with -fsanitize=<this>")
set(BM_OPS_EXCLUDE "" CACHE STRING "Op ids left out of the table (the size report)")
if(BM_CACHE_DEBUG_PATHS AND NOT MSVC)
  # ccache can share debug objects when the compiler records a relative working directory.
  add_compile_options("-ffile-prefix-map=${CMAKE_BINARY_DIR}=.")
endif()

# Apple clang searches /usr/local/include before -isystem folders, so a Homebrew header there (an
# Intel Homebrew's xxhash.h on the M4 Mac) would shadow vcpkg's: plain -I for imported
# targets keeps vcpkg's first
if(APPLE)
  set(CMAKE_NO_SYSTEM_FROM_IMPORTED ON)
endif()

find_package(xxHash CONFIG REQUIRED)
find_package(blake3 CONFIG REQUIRED)
find_package(OpenSSL REQUIRED)
find_package(nlohmann_json CONFIG REQUIRED)
# rapidyaml: Parse YAML's parse engine (bineye/record/yaml_index.cpp)
find_package(ryml CONFIG REQUIRED)
# RE2 (with abseil): the regex ops and JSONPath's match() and search()
find_package(re2 CONFIG REQUIRED)
# Doubles as text and back (bineye/core/floats.h): fast_float's parser and {fmt}'s
# Dragonbox, never the OS's libc++ (macOS 12 has neither of std::to_chars's and from_chars's)
find_package(FastFloat CONFIG REQUIRED)
find_package(fmt CONFIG REQUIRED)
# The compression ops: zlib-ng in its own API (zng_*, not zlib-compatible), bzip2,
# liblzma and zstd
find_package(zlib-ng CONFIG REQUIRED)
find_package(BZip2 REQUIRED)
find_package(liblzma CONFIG REQUIRED)
find_package(zstd CONFIG REQUIRED)
# Generate QR's encoder: Nayuki's QR Code generator (MIT), C++ with exceptions
find_package(unofficial-nayuki-qr-code-generator CONFIG REQUIRED)
# Read QR's reader: ZXing-C++ (Apache-2.0), vcpkg-ports/zxing-cpp
find_package(ZXing CONFIG REQUIRED)
# The WebP of Decode image and Encode animation: libwebp's decoder and its lossless encoder
# (BSD-3-Clause), vcpkg-ports/libwebp-trimmed
find_package(webp-trimmed CONFIG REQUIRED)
find_package(Threads)

# ---- compile settings, for both libraries and everything built on them --------------------------

set(BM_COMPILE_OPTIONS "")
set(BM_LINK_OPTIONS "")
if(MSVC)
  # C4127, a constant condition: what a test of a template parameter is. VS 2022 warns about it,
  # VS 18 doesn't
  list(APPEND BM_COMPILE_OPTIONS /W4 /WX /utf-8 /permissive- /wd4324 /wd4127)
elseif(EMSCRIPTEN)
  list(APPEND BM_COMPILE_OPTIONS -Wall -Wextra -Werror -fwasm-exceptions -msimd128)
  list(APPEND BM_LINK_OPTIONS -fwasm-exceptions -msimd128)
else()
  list(APPEND BM_COMPILE_OPTIONS -Wall -Wextra)
  # GCC 12 alone warns of overlapping copies in its own std::string where there are none
  # ("[" + std::to_string(k)); the other versions keep the warning
  if(CMAKE_CXX_COMPILER_ID STREQUAL "GNU" AND CMAKE_CXX_COMPILER_VERSION VERSION_GREATER_EQUAL 12
     AND CMAKE_CXX_COMPILER_VERSION VERSION_LESS 13)
    list(APPEND BM_COMPILE_OPTIONS -Wno-restrict)
  endif()
  if(BINEYE_WARNINGS_AS_ERRORS)
    list(APPEND BM_COMPILE_OPTIONS -Werror)
  endif()
endif()
if(BM_SANITIZE)
  list(APPEND BM_COMPILE_OPTIONS -fsanitize=${BM_SANITIZE} -g -O1 -fno-omit-frame-pointer)
  list(APPEND BM_LINK_OPTIONS -fsanitize=${BM_SANITIZE})
endif()
if(BM_ENGINE_FUZZ)
  if(MSVC)
    # vcpkg's rapidyaml isn't built with AddressSanitizer, and MSVC's linker refuses objects whose
    # std::string and std::vector carry ASan's annotations beside ones that don't: the
    # annotations (container overflow reports) go; the heap's checks stay
    set(BM_MSVC_FUZZ_DEBUG /Zi)
    if(BM_CACHE_DEBUG_PATHS)
      set(BM_MSVC_FUZZ_DEBUG /Z7)
    endif()
    list(APPEND BM_COMPILE_OPTIONS /fsanitize=address /fsanitize=fuzzer ${BM_MSVC_FUZZ_DEBUG}
      /D_DISABLE_STRING_ANNOTATION /D_DISABLE_VECTOR_ANNOTATION)
    # /DEBUG: a PDB, so a finding's stack has its functions and lines
    list(APPEND BM_LINK_OPTIONS /INCREMENTAL:NO /DEBUG)
  else()
    list(APPEND BM_COMPILE_OPTIONS -fsanitize=address,fuzzer-no-link -g -O1)
    list(APPEND BM_LINK_OPTIONS -fsanitize=address)
  endif()
endif()

function(bineye_cpp_settings target)
  target_compile_features(${target} PUBLIC cxx_std_20)
  set_target_properties(${target} PROPERTIES CXX_EXTENSIONS OFF)
  target_compile_options(${target} PRIVATE ${BM_COMPILE_OPTIONS})
  target_link_options(${target} PRIVATE ${BM_LINK_OPTIONS})
  if(WIN32)
    target_compile_definitions(${target} PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN _WIN32_WINNT=0x0A00)
  endif()
endfunction()

# libarchive's 7z and RAR readers: Extract file's data for those formats
add_subdirectory(libarchive)
add_subdirectory(bineye)
add_subdirectory(bitsmixer)
