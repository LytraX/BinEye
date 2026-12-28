# libwebp's decoder and what its lossless encoder needs. The decoder's lists are those of COMMON and
# "decode" in src/*/Makefile.am. No file of the lossy encoder is here, so nothing can link it. The
# files for processors that no build of BinEye has are left out.
cmake_minimum_required(VERSION 3.16)
project(webp-trimmed C)
include(GNUInstallDirs)

set(DEC alpha_dec buffer_dec frame_dec idec_dec io_dec quant_dec rows_dec tree_dec vp8_dec vp8l_dec
        webp_dec)
set(ENC backward_references backward_references_cost histogram pixels predictor vp8l)
set(DSP alpha_processing cpu dec dec_clip_tables filters lossless lossless_enc rescaler upsampling
        yuv)
set(SSE2 alpha_processing dec filters lossless lossless_enc rescaler upsampling yuv)
set(SSE41 alpha_processing dec lossless lossless_enc upsampling yuv)
set(NEON alpha_processing dec filters lossless lossless_enc rescaler upsampling yuv)
set(UTILS bit_reader bit_writer color_cache filters huffman huffman_encode quant_levels_dec random
          rescaler thread)

list(TRANSFORM DEC REPLACE "(.+)" "src/dec/\\1.c")
list(TRANSFORM ENC REPLACE "(.+)" "src/enc/\\1_enc.c")
list(TRANSFORM DSP REPLACE "(.+)" "src/dsp/\\1.c")
list(TRANSFORM SSE2 REPLACE "(.+)" "src/dsp/\\1_sse2.c")
list(TRANSFORM SSE41 REPLACE "(.+)" "src/dsp/\\1_sse41.c")
list(TRANSFORM NEON REPLACE "(.+)" "src/dsp/\\1_neon.c")
list(TRANSFORM UTILS REPLACE "(.+)" "src/utils/\\1_utils.c")

# Each processor's files are empty for the others. Visual C++ builds those for SSE4.1 and AVX2 too,
# which the library takes when the processor has them; other compilers would need flags for them, and
# stay with SSE2. The pixels are the same
add_library(webp-trimmed STATIC ${DEC} ${ENC} ${DSP} ${SSE2} ${SSE41} ${NEON} ${UTILS}
                                src/dsp/lossless_avx2.c src/dsp/lossless_enc_avx2.c
                                src/utils/palette.c src/utils/utils.c)
target_include_directories(webp-trimmed PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}"
                           INTERFACE "$<INSTALL_INTERFACE:include>")
# Only RGBA and BGRA, no rescaling, and no pixel changed on the way to a smaller file
target_compile_definitions(webp-trimmed PRIVATE WEBP_REDUCE_CSP WEBP_REDUCE_SIZE
                                                WEBP_NEAR_LOSSLESS=0 WEBP_DISABLE_STATS)
install(TARGETS webp-trimmed EXPORT webp-trimmed ARCHIVE DESTINATION "${CMAKE_INSTALL_LIBDIR}")
install(FILES src/webp/decode.h src/webp/pixels.h src/webp/rows.h src/webp/types.h DESTINATION include/webp)
install(EXPORT webp-trimmed FILE webp-trimmed-config.cmake NAMESPACE webp-trimmed::
        DESTINATION "${CMAKE_INSTALL_LIBDIR}/cmake/webp-trimmed")
