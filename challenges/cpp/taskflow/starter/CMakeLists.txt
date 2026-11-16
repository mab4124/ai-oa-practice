cmake_minimum_required(VERSION 3.20)
project(taskflow LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

find_package(Threads REQUIRED)

add_library(taskflow
  src/queue.cpp
  src/worker_pool.cpp
  src/scheduler.cpp
)
target_include_directories(taskflow PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/include)
target_link_libraries(taskflow PUBLIC Threads::Threads)

# Every tests/test_*.cpp file becomes one test executable and one CTest test.
enable_testing()
file(GLOB TASKFLOW_TEST_SOURCES CONFIGURE_DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/tests/test_*.cpp)
foreach(test_source ${TASKFLOW_TEST_SOURCES})
  get_filename_component(test_name ${test_source} NAME_WE)
  add_executable(${test_name} ${test_source})
  target_include_directories(${test_name} PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/tests)
  target_link_libraries(${test_name} PRIVATE taskflow)
  add_test(NAME ${test_name} COMMAND ${test_name})
endforeach()
