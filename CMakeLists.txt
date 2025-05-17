cmake_minimum_required(VERSION 3.16)
project(BinEye LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# Set default build type if not specified
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE "Debug" CACHE STRING "Choose the type of build" FORCE)
endif()

# Define a platform-independent DEBUG macro
if(CMAKE_BUILD_TYPE STREQUAL "Debug")
    add_compile_definitions(BINEYE_DEBUG)
else()
    add_compile_definitions(BINEYE_RELEASE)
endif()

message(STATUS "Build type: ${CMAKE_BUILD_TYPE}")

find_package(fmt CONFIG REQUIRED)
find_package(json-c CONFIG REQUIRED)
find_package(httplib CONFIG REQUIRED)
find_package(CMakeRC CONFIG REQUIRED)

include(FetchContent)
FetchContent_Declare(
  webview
  GIT_REPOSITORY https://github.com/webview/webview.git
  GIT_TAG        0.12.0
)
FetchContent_MakeAvailable(webview)

# this will compile your entire dist/ folder into a static lib named assets_res

file(GLOB_RECURSE ASSETS_FILES "${CMAKE_SOURCE_DIR}/dist/*")

cmrc_add_resource_library(assets_res
  ALIAS assets::res
  NAMESPACE assets
  ${ASSETS_FILES}
)

set_target_properties(assets_res PROPERTIES EXCLUDE_FROM_ALL TRUE)

# 🔧 Define platform-specific flags
set(EXECUTABLE_GUI_FLAG "")
if(WIN32)
  set(EXECUTABLE_GUI_FLAG WIN32)
elseif(APPLE)
  set(EXECUTABLE_GUI_FLAG MACOSX_BUNDLE)
endif()

add_executable(BinEye
  ${EXECUTABLE_GUI_FLAG}
    src-bin/bineye.cpp
    src-bin/utils/PathUtils.cpp
)

add_executable(DevInfo
    src-devinfo/devinfo.cpp
)

target_link_libraries(BinEye
    PRIVATE
      webview::core
      fmt::fmt
      json-c::json-c
      httplib::httplib
      assets::res
)

target_include_directories(BinEye PRIVATE
    ${CMAKE_BINARY_DIR}  # This is where cmrc.hpp is generated
    ${CMAKE_SOURCE_DIR}/src-bin
)

target_link_libraries(DevInfo
    PRIVATE
      fmt::fmt
)

# Platform-specific dependencies
if(WIN32)
  target_compile_definitions(BinEye PRIVATE WEBVIEW_STATIC)

  # 🚨 THIS IS WHAT FIXES THE CONSOLE WINDOW
  # tells linker to treat main() as entry point even in GUI subsystem
  target_link_options(BinEye PRIVATE "/ENTRY:mainCRTStartup")

  target_link_libraries(BinEye PRIVATE user32 ole32 oleaut32 uuid gdi32)
elseif(APPLE)
  find_library(WEBKIT_LIBRARY WebKit REQUIRED)
  target_link_libraries(BinEye PRIVATE ${WEBKIT_LIBRARY})
elseif(UNIX)
  find_package(PkgConfig REQUIRED)
  pkg_check_modules(GTK REQUIRED gtk+-3.0 webkit2gtk-4.1)
  target_include_directories(BinEye PRIVATE ${GTK_INCLUDE_DIRS})
  target_link_libraries(BinEye PRIVATE ${GTK_LIBRARIES})
endif()

# set(APP_BUNDLE_DIR   "${CMAKE_SOURCE_DIR}/dist")
# # this evaluates to the folder containing your BinEye(.exe/.app) at build time
# set(OUT_DIR           "$<TARGET_FILE_DIR:BinEye>")

# if(CMAKE_BUILD_TYPE STREQUAL "Release")
#   add_custom_command(
#     TARGET  BinEye
#     POST_BUILD
#       COMMAND ${CMAKE_COMMAND} -E copy_directory
#         "${APP_BUNDLE_DIR}"
#         "${OUT_DIR}/dist"
#     COMMENT "Copy dist/ to output directory"
#   )
# endif()
