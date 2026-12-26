# Not a trimmed copy of a port of vcpkg's, as openssl and zstd here are: the README.md beside this
# folder says why, what the patch changes, and what of the archive is left out.
vcpkg_check_linkage(ONLY_STATIC_LIBRARY)

vcpkg_download_distfile(ARCHIVE
    URLS "https://github.com/zxing-cpp/zxing-cpp/releases/download/v${VERSION}/zxing-cpp-${VERSION}.tar.gz"
    FILENAME "zxing-cpp-${VERSION}.tar.gz"
    SHA512 c25821665c3ffff520d8c02984cacc2d3eb83f789e65abb6635d589a9c9df1fb0e20ad7b83f16cb2bab52d328ed6b600775530b3ed651b3b033f883756443ead
)
vcpkg_extract_source_archive(SOURCE_PATH
    ARCHIVE "${ARCHIVE}"
    PATCHES
        steps.patch
)

# What isn't built can't come in by accident: libzint and libzueci (BSD-3-Clause) make barcodes and
# convert text, which the QR reader needs neither of
file(REMOVE_RECURSE
    "${SOURCE_PATH}/core/src/libzint"
    "${SOURCE_PATH}/core/src/libzueci"
    "${SOURCE_PATH}/wrappers"
)

# For size on the web, where the engine is downloaded. The flags of vcpkg's triplets don't do: CMake's
# own -O3 for a release comes after them
set(FOR_SIZE "")
if(VCPKG_TARGET_IS_EMSCRIPTEN)
    set(FOR_SIZE "-DCMAKE_CXX_FLAGS_RELEASE=-Oz -DNDEBUG")
endif()
# Some processors round a product and a sum once instead of twice: a code's corners would then differ
# by a pixel from one machine to another
if(NOT VCPKG_TARGET_IS_WINDOWS)
    string(APPEND VCPKG_C_FLAGS " -ffp-contract=off")
    string(APPEND VCPKG_CXX_FLAGS " -ffp-contract=off")
endif()

vcpkg_cmake_configure(
    SOURCE_PATH "${SOURCE_PATH}"
    OPTIONS
        -DZXING_READERS=ON
        -DZXING_WRITERS=OFF
        -DZXING_ENABLE_QRCODE=ON
        -DZXING_ENABLE_1D=OFF
        -DZXING_ENABLE_AZTEC=OFF
        -DZXING_ENABLE_DATAMATRIX=OFF
        -DZXING_ENABLE_MAXICODE=OFF
        -DZXING_ENABLE_PDF417=OFF
        -DZXING_ENABLE_UNICODE=OFF
        -DZXING_C_API=OFF
        -DZXING_EXAMPLES=OFF
        -DZXING_UNIT_TESTS=OFF
        -DZXING_BLACKBOX_TESTS=OFF
        -DZXING_DEPENDENCIES=LOCAL
        ${FOR_SIZE}
)
vcpkg_cmake_install()
vcpkg_cmake_config_fixup(PACKAGE_NAME ZXing CONFIG_PATH lib/cmake/ZXing)
vcpkg_fixup_pkgconfig()
file(REMOVE_RECURSE "${CURRENT_PACKAGES_DIR}/debug/include" "${CURRENT_PACKAGES_DIR}/debug/share")

vcpkg_install_copyright(
    COMMENT "ZXing-C++ is under the Apache License 2.0, and was changed by BinEye (steps.patch). Its Utf.cpp holds a UTF-8 decoder under the MIT License."
    FILE_LIST
        "${SOURCE_PATH}/LICENSE"
        "${CMAKE_CURRENT_LIST_DIR}/utf-8-decoder.txt"
)
