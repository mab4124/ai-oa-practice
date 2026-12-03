# MiniGit (maintainer notes)

> This file is for challenge maintainers. It is **not** copied into candidate workspaces
> and is never given to the AI tutor. It describes the seeded defects.

| | |
| --- | --- |
| Challenge id | `minigit-object-storage` |
| Language | C++20 (CMake, zlib) |
| Difficulty | Medium |
| Category | Bug fixing, repository comprehension |
| Runner profile | `cpp-cmake-ctest` |

## Layout

* `starter/` - the repository the candidate receives, including the test harness
  `tests/rj_test.hpp` and helpers in `tests/test_support.hpp`.
* `evaluation/` - additional `test_*.cpp` files. `CMakeLists.txt` globs `tests/test_*.cpp`,
  so they become extra test executables when copied next to the visible tests.
* `solution/` - reference overlay: `object.cpp`, `blob.cpp`, `compression.cpp`,
  `repository.cpp`.

## Seeded defects

| # | File | Defect | Requirement |
| - | ---- | ------ | ----------- |
| 1 | `object.cpp` | `header += "\0"` appends nothing, so there is no NUL separator | 3 |
| 2 | `object.cpp` | size computed with `strlen`, wrong for binary data and UB for views | 2, 3 |
| 3 | `object.cpp` | `parse_object` builds content with `std::string(const char*)`, truncating at NUL; no size/type validation | 2, 4 |
| 4 | `blob.cpp` | `Blob::id` hashes the raw data instead of the serialized object | 1 |
| 5 | `repository.cpp` | `object_path` uses `substr(3)`, dropping the third hex digit; ids are not validated | 5 |
| 6 | `repository.cpp` | `init` uses `create_directory`, failing for missing parents | 8 |
| 7 | `repository.cpp` | `read` returns an empty blob for missing objects, leaks `std::runtime_error` for bad zlib data and never verifies the hash | 6, 7 |
| 8 | `compression.cpp` | `inflate_bytes` stops when input is exhausted: truncated streams are accepted and large outputs are cut short | 6, 7 |

## Verifying

`oa-practice challenges verify minigit-object-storage`
