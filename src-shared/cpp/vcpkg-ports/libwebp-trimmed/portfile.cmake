# A port of our own beside vcpkg's libwebp: the README.md beside this folder says why, and what the
# patch changes.
vcpkg_check_linkage(ONLY_STATIC_LIBRARY)

vcpkg_from_github(
    OUT_SOURCE_PATH SOURCE_PATH
    REPO webmproject/libwebp
    REF "v${VERSION}"
    SHA512 298e0ad4c09392213baf5abb69d330c6203b618800073fe2df91d01d35034197c5d3e29a74573b06971473c52c74514f0e6e0f6c8162f923e2dd15cb1a692aef
    HEAD_REF master
    PATCHES
        rows.patch
        pixels.patch
)

# The project's own builds the lossy encoder too, whatever its options say
file(COPY "${CMAKE_CURRENT_LIST_DIR}/CMakeLists.txt" DESTINATION "${SOURCE_PATH}")

# For size on the web, where the engine is downloaded. The flags of vcpkg's triplets don't do: CMake's
# own -O3 for a release comes after them
set(FOR_SIZE "")
if(VCPKG_TARGET_IS_EMSCRIPTEN)
    set(FOR_SIZE "-DCMAKE_C_FLAGS_RELEASE=-Os -DNDEBUG")
endif()

vcpkg_cmake_configure(SOURCE_PATH "${SOURCE_PATH}" OPTIONS ${FOR_SIZE})
vcpkg_cmake_install()
vcpkg_cmake_config_fixup(PACKAGE_NAME webp-trimmed CONFIG_PATH lib/cmake/webp-trimmed)
file(REMOVE_RECURSE "${CURRENT_PACKAGES_DIR}/debug/include" "${CURRENT_PACKAGES_DIR}/debug/share")

vcpkg_install_copyright(
    COMMENT "libwebp's decoder and its lossless encoder, under the BSD 3-Clause License, changed by BinEye (rows.patch, pixels.patch). The grant of patent rights that comes with it follows the license."
    FILE_LIST
        "${SOURCE_PATH}/COPYING"
        "${SOURCE_PATH}/PATENTS"
)
