## Build the execution images

There is one image per language: C++20 (GCC and CMake), Python 3.12 (pytest) and
Node.js 22 (`node:test`). Building them downloads the base images once, about 1 GB.
Test runs work offline after that.

You only need to do this once, and again after an update that changes the runners.
