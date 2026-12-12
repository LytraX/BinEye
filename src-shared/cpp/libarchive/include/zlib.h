/*
 * zlib's API as libarchive's 7z reader uses it (Deflate: inflateInit2, inflate, inflateReset,
 * inflateEnd; and crc32), served by the engine's zlib-ng in its own API (zng_*). Only
 * bm_libarchive sees this header (a private include folder), so nothing else can take it for
 * zlib's.
 *
 * Why not zlib-ng's compat API: it's a switch of the whole library's build (ZLIB_COMPAT), so the
 * engine's one zlib-ng gives either zlib's names or its own, and the compression ops use its own
 * (compress/deflate.cpp). A second zlib (vcpkg's, or zlib-ng built again with ZLIB_COMPAT) would be
 * a second inflate in the web worker. zng_stream has z_stream's members with the same names, so
 * libarchive's code reads as it is.
 */
#ifndef BM_LIBARCHIVE_ZLIB_H
#define BM_LIBARCHIVE_ZLIB_H

#include <stddef.h>
#include <zlib-ng.h>

typedef unsigned char Bytef;
typedef unsigned int uInt;
typedef unsigned long uLong;

#define z_stream zng_stream
#define inflateInit2(strm, windowBits) zng_inflateInit2((strm), (windowBits))
#define inflate(strm, flush) zng_inflate((strm), (flush))
#define inflateReset(strm) zng_inflateReset(strm)
#define inflateEnd(strm) zng_inflateEnd(strm)
/* libarchive's CRC-32 of its headers and of each entry's data (size_t lengths: crc32_z) */
#define crc32(crc, buf, len) \
    ((unsigned long)zng_crc32_z((uint32_t)(crc), (const uint8_t*)(buf), (size_t)(len)))

#endif
