# MiniGit: Broken Object Storage

**Language:** C++20 · **Difficulty:** Medium · **Estimated time:** 50 minutes

## Background

MiniGit is a small, educational object store that saves file contents ("blobs") the way
Git stores loose objects: serialized with a `blob <size>\0` header, identified by the
SHA-1 of that serialized form, compressed with zlib, and written to
`objects/<2 hex digits>/<38 hex digits>`.

`README.md` in the repository is the specification. A recent refactoring broke the
storage path in several places:

* Objects cannot be read back after being written.
* Binary files come back truncated at the first NUL byte.
* Object ids do not match `git hash-object`.
* Files appear in the wrong place inside `objects/`.
* Creating a repository in a directory that does not exist yet fails.
* A damaged object file sometimes crashes the program and sometimes silently returns an
  empty or wrong blob.

## Your task

Investigate the code base, find the defects and fix them so that MiniGit behaves as
specified in `README.md`. Keep the public headers' interfaces unchanged.

## Requirements

1. **Deterministic object identifiers** - the id is the SHA-1 of the complete
   serialized object and matches `git hash-object`.
2. **Binary-safe storage** - content may contain NUL bytes and any byte value.
3. **Serialization** - `blob <byte count>\0<content>`, with the correct length.
4. **Deserialization** - well-formed objects are decoded exactly; malformed ones raise
   `CorruptObjectError`.
5. **Content-addressed paths** - `objects/<first 2>/<remaining 38>`; invalid ids raise
   `std::invalid_argument`.
6. **Retrieval** - stored blobs are read back byte for byte, including large ones;
   missing objects raise `ObjectNotFoundError`.
7. **Corruption handling** - garbage, truncated, mis-sized or tampered object files raise
   `CorruptObjectError` and never return wrong data.
8. **Directory creation** - `init()` creates missing parent directories.

## Working on the challenge

* Build and run the visible tests with **AI OA Practice: Run Tests** (or `oa-practice test`).
  Compilation happens inside the sandbox; you do not need a local compiler.
* Each `tests/test_*.cpp` file is one test executable. The tiny harness in
  `tests/rj_test.hpp` reports one line per test case.
* Your submission is also checked against additional tests for edge cases and
  corruption scenarios, and for compiler warnings with `-Wall -Wextra`.
* `tests/` and `CMakeLists.txt` are restored to their original contents when your
  submission is evaluated. You may add your own `tests/test_*.cpp` files.

## Hints for getting started

Follow `Repository::write` and then `Repository::read` call by call. The SHA-1
implementation in `hash.cpp` is correct; the problems are in how the other pieces use
bytes, sizes and paths.
