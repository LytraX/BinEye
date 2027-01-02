# BinEye's shared C++ (docs/en/architecture/bitsmixer/ENGINE.md, "Layout and namespaces"): the
# chunk store, the rope and the sink, the typed errors, the hashes, the numbers and the platform
# (core/), the text codecs, Detect encoding, Fix mojibake, Unicode and regex (text/), the record's
# parsers, writers and queries (record/), the digests (hash/) and the ciphers' context (cipher/),
# both header-only on OpenSSL, which their users link, the compression formats (compress/:
# zlib-ng, bzip2, liblzma, zstd; and the archives, ZIP and tar), and the image value and the
# picture files' readers and writers (image/, on zlib-ng and libwebp), and PEM, OIDs and
# DER read and written (pki/, no OpenSSL). Everything is in namespace bineye.
#
# The boundary: nothing here includes BitsMixer's engine. Its include folder is this one only, so
# an #include of a bitsmixer/ header fails to compile.
#
# Targets:
#   bineye_shared   a static library
#   bineye_secrets  what secrets are encrypted with (secrets/), on OpenSSL, for the engine's session and the
#                   desktop host
set(BINEYE_SHARED_SOURCES
  compress/archive.cpp compress/bzip2.cpp compress/codec.cpp compress/deflate.cpp compress/tar.cpp
  compress/libarchive_data.cpp compress/rar.cpp compress/sevenzip.cpp compress/xz.cpp compress/zip.cpp compress/zstd.cpp
  core/chunk_sink.cpp core/crc32.cpp core/errors.cpp core/floats.cpp core/hash.cpp core/number.cpp
  core/number_text.cpp core/numeric.cpp core/op_memory.cpp core/platform_posix.cpp core/platform_web.cpp
  core/platform_win.cpp core/rope.cpp core/small_blocks_web.cpp core/store.cpp core/wide.cpp
  date/date.cpp date/epoch.cpp date/parse.cpp date/pattern.cpp
  detect/catalog.cpp detect/detect.cpp
  fake/fake.cpp
  format/description.cpp format/interp.cpp
  image/animation.cpp image/animation_gif.cpp image/animation_png.cpp image/animation_webp.cpp
  image/bmp_reader.cpp image/bmp_writer.cpp
  image/colour_table.cpp image/gif_reader.cpp image/gif_writer.cpp image/jpeg_entropy.cpp
  image/jpeg_pixels.cpp image/jpeg_reader.cpp image/picture.cpp image/pixels.cpp image/png.cpp
  image/png_reader.cpp image/png_writer.cpp image/row_writer.cpp image/svg.cpp image/svg_canvas.cpp
  image/svg_outline.cpp image/svg_style.cpp image/webp_reader.cpp
  media/aiff.cpp media/asf.cpp media/avi.cpp media/blocks.cpp media/bmp.cpp media/flac.cpp
  media/flv.cpp media/gif.cpp media/heif.cpp media/id3.cpp media/isobmff.cpp media/jpeg.cpp
  media/media.cpp media/mkv.cpp media/mp3.cpp media/mp4.cpp media/ogg.cpp media/png.cpp
  media/riff.cpp media/tiff.cpp media/wav.cpp media/webp.cpp media/xmp.cpp
  password/password.cpp
  pki/der.cpp pki/oid.cpp pki/pem.cpp
  record/comments.cpp record/convert.cpp record/convert_toml.cpp record/convert_yaml.cpp
  record/edit.cpp record/json_value.cpp record/text_slots.cpp
  record/css_select.cpp record/format.cpp record/xml_write.cpp record/html_index.cpp record/html_text.cpp
  record/csv_index.cpp record/csv_write.cpp record/html_tokenizer.cpp record/item_text.cpp record/json_index.cpp record/jsonpath.cpp
  record/fields.cpp record/match_record.cpp record/plist.cpp record/query.cpp record/tree_record.cpp record/record.cpp record/scalar_pieces.cpp record/scalar_text.cpp
  record/select.cpp record/toml_index.cpp record/xml_index.cpp record/xml_json.cpp
  record/xml_text.cpp record/xpath.cpp record/yaml_index.cpp
  text/charset_names.cpp text/cjk.cpp text/detect.cpp text/encodings.cpp text/mojibake.cpp text/regex.cpp text/stats.cpp
  text/unicode.cpp)

# xxh3 inline per x86 instruction set (core/hash_isa.cpp says why)
set(BINEYE_ISA_OBJECTS "")
set(BINEYE_TARGET_ARCH "${CMAKE_SYSTEM_PROCESSOR}")
if(APPLE AND CMAKE_OSX_ARCHITECTURES)
  set(BINEYE_TARGET_ARCH "${CMAKE_OSX_ARCHITECTURES}")
elseif(MSVC AND CMAKE_CXX_COMPILER_ARCHITECTURE_ID)
  # The compiler's target, not the host's: the desktop's arm64 build is a cross build on x64
  # (CMAKE_SYSTEM_PROCESSOR stays AMD64 there)
  set(BINEYE_TARGET_ARCH "${CMAKE_CXX_COMPILER_ARCHITECTURE_ID}")
endif()
if(BINEYE_TARGET_ARCH MATCHES "^(AMD64|x86_64|amd64|x64)$" AND NOT EMSCRIPTEN)
  foreach(isa sse2 avx2 avx512)
    add_library(bineye_hash_${isa} OBJECT core/hash_isa.cpp)
    bineye_cpp_settings(bineye_hash_${isa})
    target_include_directories(bineye_hash_${isa} PRIVATE "${CMAKE_CURRENT_LIST_DIR}")
    target_link_libraries(bineye_hash_${isa} PRIVATE xxHash::xxhash)
    string(TOUPPER ${isa} _ISA)
    target_compile_definitions(bineye_hash_${isa} PRIVATE BINEYE_XXH_ISA=${isa}
      BINEYE_XXH_VECTOR=XXH_${_ISA})
    if(isa STREQUAL "avx2")
      target_compile_options(bineye_hash_${isa} PRIVATE $<IF:$<BOOL:${MSVC}>,/arch:AVX2,-mavx2>)
    elseif(isa STREQUAL "avx512")
      target_compile_options(bineye_hash_${isa} PRIVATE
        $<IF:$<BOOL:${MSVC}>,/arch:AVX512,-mavx512f$<SEMICOLON>-mavx512bw$<SEMICOLON>-mavx512vl>)
    endif()
    list(APPEND BINEYE_ISA_OBJECTS $<TARGET_OBJECTS:bineye_hash_${isa}>)
  endforeach()
endif()

add_library(bineye_shared STATIC ${BINEYE_SHARED_SOURCES} ${BINEYE_ISA_OBJECTS})
if(EMSCRIPTEN)
  # XML and XPath for size in WebAssembly: the web worker's download (ENGINE.md,
  # "XPath")
  set_source_files_properties(record/xml_index.cpp record/xml_text.cpp record/xpath.cpp
    TARGET_DIRECTORY bineye_shared PROPERTIES COMPILE_OPTIONS "-Oz")
  # HTML and CSS selectors, for the same reason
  set_source_files_properties(record/css_select.cpp record/html_index.cpp record/html_text.cpp
    record/html_tokenizer.cpp TARGET_DIRECTORY bineye_shared PROPERTIES COMPILE_OPTIONS "-Oz")
  # The number reader and an element's string-value, for the same reason; the Tree node's
  # template and its text slots, read once a run
  set_source_files_properties(core/number.cpp record/item_text.cpp record/json_value.cpp
    record/text_slots.cpp
    TARGET_DIRECTORY bineye_shared PROPERTIES COMPILE_OPTIONS "-Oz")
  # Parse media's readers and its record: they read kilobytes of a file's structure, so
  # their speed is the reads', not the code's (the audio and video readers too)
  set_source_files_properties(media/aiff.cpp media/asf.cpp media/avi.cpp media/blocks.cpp
    media/bmp.cpp media/flac.cpp media/flv.cpp media/gif.cpp media/heif.cpp media/id3.cpp
    media/isobmff.cpp media/jpeg.cpp media/media.cpp media/mkv.cpp media/mp3.cpp media/mp4.cpp
    media/ogg.cpp media/png.cpp media/riff.cpp media/tiff.cpp media/wav.cpp media/webp.cpp
    media/xmp.cpp
    record/tree_record.cpp
    TARGET_DIRECTORY bineye_shared PROPERTIES COMPILE_OPTIONS "-Oz")
  # A WebP's chunks, for the same reason; its picture is the library's work
  set_source_files_properties(image/webp_reader.cpp
    TARGET_DIRECTORY bineye_shared PROPERTIES COMPILE_OPTIONS "-Oz")
  # An SVG's elements, styles and outlines, for the same reason; its rows are the canvas's work
  set_source_files_properties(image/svg.cpp image/svg_outline.cpp image/svg_style.cpp
    TARGET_DIRECTORY bineye_shared PROPERTIES COMPILE_OPTIONS "-Oz")
  # Parse P-list's reader, for the same reason: a property list is a few megabytes at most
  set_source_files_properties(record/plist.cpp
    TARGET_DIRECTORY bineye_shared PROPERTIES COMPILE_OPTIONS "-Oz")
endif()
# A drawing's numbers are the same everywhere only while no compiler joins a product and a sum
if(NOT MSVC)
  set_property(SOURCE image/svg.cpp image/svg_canvas.cpp image/svg_outline.cpp image/svg_style.cpp
    TARGET_DIRECTORY bineye_shared APPEND PROPERTY COMPILE_OPTIONS "-ffp-contract=off")
endif()
bineye_cpp_settings(bineye_shared)
# Only this folder: the boundary
target_include_directories(bineye_shared PUBLIC "${CMAKE_CURRENT_LIST_DIR}")
target_link_libraries(bineye_shared PUBLIC xxHash::xxhash BLAKE3::blake3)
target_link_libraries(bineye_shared PRIVATE ryml::ryml)
target_link_libraries(bineye_shared PRIVATE FastFloat::fast_float fmt::fmt)
target_link_libraries(bineye_shared PUBLIC re2::re2)
# The compression formats (compress/)
target_link_libraries(bineye_shared PRIVATE zlib-ng::zlib BZip2::BZip2 liblzma::liblzma
  $<IF:$<TARGET_EXISTS:zstd::libzstd_shared>,zstd::libzstd_shared,zstd::libzstd_static>)
# A WebP's picture (image/webp_reader.cpp)
target_link_libraries(bineye_shared PRIVATE webp-trimmed::webp-trimmed)
# 7z's and RAR's data through libarchive's readers
target_link_libraries(bineye_shared PRIVATE bm_libarchive)
if(Threads_FOUND)
  target_link_libraries(bineye_shared PUBLIC Threads::Threads)
endif()

# One JSON text checked, for the desktop host's C++17 (record/json_check.h): a library of its own
# that links the shared code privately, so the engine's C++20 and include folders stay inside it
add_library(bineye_json_check STATIC EXCLUDE_FROM_ALL record/json_check.cpp)
target_compile_features(bineye_json_check PRIVATE cxx_std_20)
set_target_properties(bineye_json_check PROPERTIES CXX_EXTENSIONS OFF)
target_compile_options(bineye_json_check PRIVATE ${BM_COMPILE_OPTIONS})
if(WIN32)
  target_compile_definitions(bineye_json_check PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN
    _WIN32_WINNT=0x0A00)
endif()
target_link_libraries(bineye_json_check PRIVATE bineye_shared)

# What secrets are encrypted with (secrets/crypto.h). The desktop host's C++17 links it too, so the
# engine's C++20 and include folders stay inside it as well
add_library(bineye_secrets STATIC secrets/crypto.cpp secrets/json_text.cpp)
target_compile_features(bineye_secrets PRIVATE cxx_std_20)
set_target_properties(bineye_secrets PROPERTIES CXX_EXTENSIONS OFF)
target_compile_options(bineye_secrets PRIVATE ${BM_COMPILE_OPTIONS})
if(WIN32)
  target_compile_definitions(bineye_secrets PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN _WIN32_WINNT=0x0A00)
endif()
target_link_libraries(bineye_secrets PRIVATE bineye_shared OpenSSL::Crypto)
