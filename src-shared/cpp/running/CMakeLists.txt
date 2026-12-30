# The BinEyes that run on this machine (entry.h) and the agents' connection to their windows
# (window.h, links.h): the library the desktop app, its `--mcp` and bineye-cli link. Its headers are
# C++17, as the app's sources are. The folder that adds this one has added src-shared/cpp before it.
find_package(nlohmann_json CONFIG REQUIRED)
find_package(OpenSSL REQUIRED)
find_package(Threads)

if(NOT TARGET bineye_lent)
  add_subdirectory("${CMAKE_CURRENT_LIST_DIR}/../lent" lent)
endif()

add_library(bineye_running STATIC carried.cpp carried.h channel.cpp channel.h entry.cpp entry.h identity.cpp identity.h
  links.cpp links.h settings.cpp settings.h whole_file.h window.cpp window.h)
# Not bineye_cpp_settings: its C++20 is public, and would reach the app's own sources
target_compile_features(bineye_running PRIVATE cxx_std_20)
set_target_properties(bineye_running PROPERTIES CXX_EXTENSIONS OFF)
target_compile_options(bineye_running PRIVATE ${BM_COMPILE_OPTIONS})
if(WIN32)
  target_compile_definitions(bineye_running PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN _WIN32_WINNT=0x0A00)
endif()
target_include_directories(bineye_running PUBLIC "${CMAKE_CURRENT_LIST_DIR}")
# What its headers don't show is private: the app's C++17 sources get none of it
target_link_libraries(bineye_running PRIVATE bineye_shared nlohmann_json::nlohmann_json
  OpenSSL::Crypto)
target_link_libraries(bineye_running PUBLIC bineye_lent)
if(Threads_FOUND)
  target_link_libraries(bineye_running PUBLIC Threads::Threads)
endif()

# Windows that start, end, crash, open and save documents, and servers that connect, ask, are
# stopped and die, against a simple model. Built only when asked for (`--target running-tests`),
# never shipped. `running-tests [seed] [steps]`
# The storage file is written there as the app writes it
add_executable(running-tests EXCLUDE_FROM_ALL tests/running_tests.cpp
  "${CMAKE_CURRENT_LIST_DIR}/../../../src-bin/infrastructure/AtomicFile.cpp")
bineye_cpp_settings(running-tests)
target_link_libraries(running-tests PRIVATE bineye_running nlohmann_json::nlohmann_json)
