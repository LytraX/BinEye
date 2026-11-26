# libarchive's readers of 7z, RAR (1.5 to 4.x) and RAR5, for Extract file's data (task 147;
# ENGINE.md, "7z and RAR"; ./README.md says why it's built here rather than through vcpkg).
#
# upstream/ is libarchive 3.8.9's own files (BSD-2-Clause, upstream/COPYING), byte for byte: the
# 17 sources these readers link and the headers they include, nothing else (no writer, no other
# format or filter, no disk access). scripts/bitsmixer/check-vcpkg-overlays.mjs holds them to
# libarchive's release at vcpkg's baseline (./SOURCE.json). include/ is ours: the configuration
# (PLATFORM_CONFIG_H, libarchive's way for a hand-built one) and zlib.h, which serves Deflate in a
# 7z from the engine's zlib-ng.
#
# Target:
#   bm_libarchive   a static C library; its users include <archive.h> and <archive_entry.h>
set(BM_LIBARCHIVE_SOURCES
  archive_acl.c archive_blake2s_ref.c archive_blake2sp_ref.c archive_check_magic.c archive_entry.c
  archive_entry_sparse.c archive_entry_xattr.c archive_ppmd7.c archive_read.c
  archive_read_support_format_7zip.c archive_read_support_format_rar.c
  archive_read_support_format_rar5.c archive_string.c archive_string_sprintf.c archive_time.c
  archive_util.c archive_virtual.c)
if(WIN32)
  # __la_* (the C library's names on Windows) for archive_string.c and archive_util.c
  list(APPEND BM_LIBARCHIVE_SOURCES archive_windows.c)
endif()
list(TRANSFORM BM_LIBARCHIVE_SOURCES PREPEND "${CMAKE_CURRENT_LIST_DIR}/upstream/libarchive/")
if(NOT WIN32)
  # archive_random(), which archive_util.c's temporary files name on POSIX: a refusal, not
  # archive_random.c's /dev/urandom (bm_libarchive_stubs.c says why)
  list(APPEND BM_LIBARCHIVE_SOURCES "${CMAKE_CURRENT_LIST_DIR}/bm_libarchive_stubs.c")
endif()

add_library(bm_libarchive STATIC ${BM_LIBARCHIVE_SOURCES})
set_target_properties(bm_libarchive PROPERTIES C_STANDARD 99 C_STANDARD_REQUIRED ON)
# Ours first: zlib.h must be this folder's, never a zlib's that a package put in vcpkg's folder
target_include_directories(bm_libarchive BEFORE PRIVATE "${CMAKE_CURRENT_LIST_DIR}/include")
target_include_directories(bm_libarchive PUBLIC "${CMAKE_CURRENT_LIST_DIR}/upstream/libarchive")
target_compile_definitions(bm_libarchive PRIVATE PLATFORM_CONFIG_H="bm_libarchive_config.h")
target_compile_definitions(bm_libarchive PUBLIC LIBARCHIVE_STATIC)
if(WIN32)
  target_compile_definitions(bm_libarchive PRIVATE _CRT_SECURE_NO_WARNINGS
    _CRT_NONSTDC_NO_DEPRECATE WIN32_LEAN_AND_MEAN _WIN32_WINNT=0x0A00)
endif()
# libarchive's code as it is: its own warnings aren't the engine's to fix. The sanitizer and fuzz
# builds instrument it like the engine's code, so the fuzz targets reach into its readers
set(BM_LIBARCHIVE_OPTIONS "")
if(MSVC)
  list(APPEND BM_LIBARCHIVE_OPTIONS /W0 /utf-8)
else()
  list(APPEND BM_LIBARCHIVE_OPTIONS -w)
endif()
if(EMSCRIPTEN)
  list(APPEND BM_LIBARCHIVE_OPTIONS -msimd128)
endif()
if(BM_SANITIZE)
  list(APPEND BM_LIBARCHIVE_OPTIONS -fsanitize=${BM_SANITIZE} -g -O1 -fno-omit-frame-pointer)
endif()
if(BM_ENGINE_FUZZ)
  if(MSVC)
    list(APPEND BM_LIBARCHIVE_OPTIONS /fsanitize=address /fsanitize=fuzzer /Zi)
  else()
    list(APPEND BM_LIBARCHIVE_OPTIONS -fsanitize=address,fuzzer-no-link -g -O1)
  endif()
endif()
target_compile_options(bm_libarchive PRIVATE ${BM_LIBARCHIVE_OPTIONS})
# The engine's own compression libraries (task 140): liblzma for LZMA, LZMA2 and the BCJ, ARM,
# ARM64, PowerPC, IA-64, SPARC, RISC-V and Delta filters; bzip2; zlib-ng for Deflate
target_link_libraries(bm_libarchive PRIVATE zlib-ng::zlib BZip2::BZip2 liblzma::liblzma)
if(WIN32)
  # archive_util.c's temporary files (__archive_mktempx) call CNG's BCrypt on Windows: never
  # reached here (nothing is written), but in the object the readers need, so linked, as vcpkg's
  # port links it
  target_link_libraries(bm_libarchive PRIVATE bcrypt)
endif()
