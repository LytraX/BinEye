# The engine's WebAssembly packages: vcpkg's community wasm32-emscripten triplet, with SIMD and
# the engine's settings (task 103's st-simd build). Used by the engine's own build
# (src-shared/cpp/engine/CMakeLists.txt adds this folder to VCPKG_OVERLAY_TRIPLETS).
set(VCPKG_ENV_PASSTHROUGH_UNTRACKED EMSCRIPTEN_ROOT EMSDK PATH)

if(NOT DEFINED ENV{EMSCRIPTEN_ROOT})
  find_path(EMSCRIPTEN_ROOT "emcc")
else()
  set(EMSCRIPTEN_ROOT "$ENV{EMSCRIPTEN_ROOT}")
endif()
if(NOT EMSCRIPTEN_ROOT)
  if(NOT DEFINED ENV{EMSDK})
    message(FATAL_ERROR "emcc isn't on PATH and EMSDK isn't set")
  endif()
  set(EMSCRIPTEN_ROOT "$ENV{EMSDK}/upstream/emscripten")
endif()
if(NOT EXISTS "${EMSCRIPTEN_ROOT}/cmake/Modules/Platform/Emscripten.cmake")
  message(FATAL_ERROR "Emscripten.cmake isn't under ${EMSCRIPTEN_ROOT}")
endif()

set(VCPKG_TARGET_ARCHITECTURE wasm32)
set(VCPKG_CRT_LINKAGE dynamic)
set(VCPKG_LIBRARY_LINKAGE static)
set(VCPKG_CMAKE_SYSTEM_NAME Emscripten)
# vcpkg's wrapper toolchain applies VCPKG_C(XX)_FLAGS, which Emscripten.cmake alone would drop
set(VCPKG_CHAINLOAD_TOOLCHAIN_FILE "${VCPKG_ROOT_DIR}/scripts/toolchains/emscripten.cmake")
set(VCPKG_BUILD_TYPE release)
set(VCPKG_C_FLAGS "-O3 -msimd128")
set(VCPKG_CXX_FLAGS "-O3 -msimd128 -fwasm-exceptions")
# BLAKE3 1.8.7 has no WebAssembly SIMD code, and its CMake would pick x86 files: its portable C
set(VCPKG_CMAKE_CONFIGURE_OPTIONS -DBLAKE3_SIMD_TYPE=none)
