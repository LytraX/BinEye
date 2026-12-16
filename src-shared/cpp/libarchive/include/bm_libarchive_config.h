/*
 * libarchive's configuration for BitsMixer's engine (ENGINE.md, "7z and RAR"): the
 * readers of 7z, RAR (1.5 to 4.x) and RAR5 only, built from the vendored sources in ../upstream by
 * ../CMakeLists.txt, which passes PLATFORM_CONFIG_H naming this file (libarchive's own way for a
 * hand-built configuration, archive_platform.h). One file for every platform the engine builds on:
 * MSVC, clang and gcc on macOS and Linux, and Emscripten.
 *
 * What's on: the C library's headers, liblzma (LZMA, LZMA2 and the filters in 7z), bzip2 (BZip2 in
 * 7z) and zlib's inflate for Deflate in 7z, which ./zlib.h serves from the engine's zlib-ng. What's
 * off: iconv and the locale's character sets (the engine reads the names itself, from the bytes
 * stored: compress/sevenzip.cpp, compress/rar.cpp), crypto libraries (libarchive decrypts neither
 * 7z's nor RAR's AES), ACLs, xattrs, zstd and lz4 (7z's zstd isn't 7-Zip's), and every file
 * system call: the readers get the archive through callbacks over the engine's bytes, and nothing
 * is written.
 */
#ifndef BM_LIBARCHIVE_CONFIG_H_INCLUDED
#define BM_LIBARCHIVE_CONFIG_H_INCLUDED

#define HAVE_DECL_SIZE_MAX 1
#define HAVE_DECL_INT32_MAX 1
#define HAVE_DECL_INT32_MIN 1
#define HAVE_DECL_UINT32_MAX 1
#define HAVE_DECL_INT64_MAX 1
#define HAVE_DECL_INT64_MIN 1
#define HAVE_DECL_UINT64_MAX 1
#define HAVE_DECL_INTMAX_MAX 1
#define HAVE_DECL_INTMAX_MIN 1
#define HAVE_DECL_UINTMAX_MAX 1
#define HAVE_INTMAX_T 1
#define HAVE_UINTMAX_T 1
#define HAVE_LONG_LONG_INT 1
#define HAVE_UNSIGNED_LONG_LONG 1
#define HAVE_UNSIGNED_LONG_LONG_INT 1
#define HAVE_WCHAR_T 1

#define HAVE_CTYPE_H 1
#define HAVE_ERRNO_H 1
#define HAVE_INTTYPES_H 1
#define HAVE_LIMITS_H 1
#define HAVE_STDARG_H 1
#define HAVE_STDINT_H 1
#define HAVE_STDLIB_H 1
#define HAVE_STRING_H 1
#define HAVE_TIME_H 1
#define HAVE_WCHAR_H 1
#define HAVE_EILSEQ 1
#define STDC_HEADERS 1

#define HAVE_MEMMOVE 1
#define HAVE_MEMSET 1
#define HAVE_STRCHR 1
#define HAVE_STRDUP 1
#define HAVE_STRERROR 1
#define HAVE_STRRCHR 1
#define HAVE_VPRINTF 1
#define HAVE_WCSCMP 1
#define HAVE_WCSCPY 1
#define HAVE_WCSLEN 1
#define HAVE_WMEMCMP 1
#define HAVE_WMEMCPY 1
#define HAVE_WMEMMOVE 1
#define HAVE_MBRTOWC 1
#define HAVE_WCRTOMB 1
#define HAVE_WCTOMB 1
#define HAVE_MBTOWC 1

#if defined(_WIN32) && !defined(__CYGWIN__)
#define HAVE_IO_H 1
#define HAVE_DIRECT_H 1
#define HAVE_PROCESS_H 1
#define HAVE_WINDOWS_H 1
#define HAVE_WINCRYPT_H 1
#define SIZEOF_WCHAR_T 2
/* The types <sys/types.h> lacks on Windows, as libarchive's own Windows configuration has them */
#define gid_t short
#define uid_t short
#define id_t unsigned long
#define pid_t int
#define mode_t unsigned short
#if defined(_WIN64)
#define ssize_t int64_t
#else
#define ssize_t long
#endif
#else
#define HAVE_DECL_SSIZE_MAX 1
#define HAVE_UNISTD_H 1
#define HAVE_STRINGS_H 1
#define HAVE_SYS_TYPES_H 1
#define HAVE_SYS_STAT_H 1
#define HAVE_SYS_TIME_H 1
#define HAVE_FCNTL_H 1
#define HAVE_GMTIME_R 1
#define HAVE_LOCALTIME_R 1
#define HAVE_TIMEGM 1
#define SIZEOF_WCHAR_T 4
#endif

/* The compression libraries, the engine's own (vcpkg's liblzma and bzip2; zlib-ng through
 * ./zlib.h) */
#define HAVE_LZMA_H 1
#define HAVE_LIBLZMA 1
#define HAVE_BZLIB_H 1
#define HAVE_LIBBZ2 1
#define HAVE_ZLIB_H 1
#define HAVE_LIBZ 1

/* The readers' memory (a RAR window, a 7z folder's dictionary, PPMd's model) through the engine's
 * (bineye/core/op_memory.h). The headers come first: the names are macros after them */
#include <stdlib.h>
#include <string.h>
#include <lzma.h>
void* bm_op_malloc(size_t n);
void* bm_op_calloc(size_t count, size_t size);
void* bm_op_realloc(void* p, size_t n);
void bm_op_free(void* p);
const lzma_allocator* bm_op_lzma_allocator(void);
#define malloc bm_op_malloc
#define calloc bm_op_calloc
#define realloc bm_op_realloc
#define free bm_op_free
#define lzma_raw_decoder(stream, filters) \
    ((stream)->allocator = bm_op_lzma_allocator(), lzma_raw_decoder((stream), (filters)))

/* Static, linked into the engine: no import or export decoration */
#define LIBARCHIVE_STATIC 1

#endif
