# The files a Flatpak's sandbox was lent (lent.h): a library of its own, C++17 like the app's
# sources, since those, the engine's host and the command-line program's files all ask it
add_library(bineye_lent STATIC "${CMAKE_CURRENT_LIST_DIR}/lent.cpp" "${CMAKE_CURRENT_LIST_DIR}/lent.h")
target_compile_features(bineye_lent PUBLIC cxx_std_17)
set_target_properties(bineye_lent PROPERTIES CXX_EXTENSIONS OFF)
target_include_directories(bineye_lent PUBLIC "${CMAKE_CURRENT_LIST_DIR}")
if(MSVC)
  target_compile_options(bineye_lent PRIVATE /W4 /utf-8 /permissive-)
endif()

# On folders made like the portal's: built only when asked for (`--target lent-tests`), never shipped
add_executable(lent-tests EXCLUDE_FROM_ALL "${CMAKE_CURRENT_LIST_DIR}/tests/lent_tests.cpp")
target_link_libraries(lent-tests PRIVATE bineye_lent)
