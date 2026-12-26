# libwebp's decoder and nothing else. The lists are those of COMMON and "decode" in src/*/Makefile.am;
# the files for processors that no build of BinEye has are left out.
cmake_minimum_required(VERSION 3.16)
project(webp-decoder C)
include(GNUInstallDirs)

set(DEC alpha_dec buffer_dec frame_dec idec_dec io_dec quant_dec rows_dec tree_dec vp8_dec vp8l_dec
        webp_dec)
set(DSP alpha_processing cpu dec dec_clip_tables filters lossless rescaler upsampling yuv)
set(SSE2 alpha_processing dec filters lossless rescaler upsampling yuv)
set(SSE41 alpha_processing dec lossless upsampling yuv)
set(NEON alpha_processing dec filters lossless rescaler upsampling yuv)
set(UTILS bit_reader color_cache filters huffman quant_levels_dec random rescaler thread)

list(TRANSFORM DEC REPLACE "(.+)" "src/dec/\\1.c")
list(TRANSFORM DSP REPLACE "(.+)" "src/dsp/\\1.c")
list(TRANSFORM SSE2 REPLACE "(.+)" "src/dsp/\\1_sse2.c")
list(TRANSFORM SSE41 REPLACE "(.+)" "src/dsp/\\1_sse41.c")
list(TRANSFORM NEON REPLACE "(.+)" "src/dsp/\\1_neon.c")
list(TRANSFORM UTILS REPLACE "(.+)" "src/utils/\\1_utils.c")

# Each processor's files are empty for the others. Visual C++ builds those for SSE4.1 and AVX2 too,
# which the library takes when the processor has them; other compilers would need flags for them, and
# stay with SSE2. The pixels are the same
add_library(webp-decoder STATIC ${DEC} ${DSP} ${SSE2} ${SSE41} ${NEON} src/dsp/lossless_avx2.c
                                ${UTILS} src/utils/palette.c src/utils/utils.c)
target_include_directories(webp-decoder PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}"
                           INTERFACE "$<INSTALL_INTERFACE:include>")
# Only RGBA and BGRA, and no rescaling
target_compile_definitions(webp-decoder PRIVATE WEBP_REDUCE_CSP WEBP_REDUCE_SIZE)
install(TARGETS webp-decoder EXPORT webp-decoder ARCHIVE DESTINATION "${CMAKE_INSTALL_LIBDIR}")
install(FILES src/webp/decode.h src/webp/rows.h src/webp/types.h DESTINATION include/webp)
install(EXPORT webp-decoder FILE webp-decoder-config.cmake NAMESPACE webp-decoder::
        DESTINATION "${CMAKE_INSTALL_LIBDIR}/cmake/webp-decoder")
