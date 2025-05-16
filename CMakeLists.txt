cmake_minimum_required(VERSION 3.16)
project(BinEye LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

find_package(fmt       CONFIG REQUIRED)
find_package(json-c    CONFIG REQUIRED)

include(FetchContent)
FetchContent_Declare(
  webview
  GIT_REPOSITORY https://github.com/webview/webview.git
  GIT_TAG        0.12.0
)
FetchContent_MakeAvailable(webview)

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
