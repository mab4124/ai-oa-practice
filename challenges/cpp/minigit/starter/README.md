# MiniGit

An educational, Git-compatible **object store** written in C++20. It is not a Git
implementation - there are no trees, commits, refs or index - but blobs are stored
exactly the way Git stores loose objects, so `git cat-file` can read them.

## Layout

| Path                              | Responsibility                                          |
| --------------------------------- | ------------------------------------------------------- |
| `include/minigit/hash.hpp`        | SHA-1 and object id validation                          |
| `include/minigit/compression.hpp` | zlib deflate / inflate                                  |
| `include/minigit/object.hpp`      | the loose object format: serialize, parse, object ids   |
| `include/minigit/blob.hpp`        | `Blob`, the only object type                            |
| `include/minigit/repository.hpp`  | `Repository`: content-addressed storage on disk         |
| `include/minigit/errors.hpp`      | `ObjectNotFoundError`, `CorruptObjectError`             |
| `src/*.cpp`                       | implementations                                         |
| `tests/`                          | one test executable per `test_*.cpp` file               |

## The object format

An object is serialized as

```
<type> SP <content length in decimal> NUL <content bytes>
```

so the blob `hello` becomes the 12 bytes `blob 5\0hello`. The length is the number of
**bytes** of content. Content is arbitrary binary data: it may contain NUL bytes and any
other byte value.

The **object id** is the SHA-1 of the complete serialized object, header included,
written as 40 lowercase hex digits. This is what `git hash-object` computes, so
`Blob("hello world\n").id()` is `3b18e512dba79e4c8300dd08aeb37f8e728b8dad`.

Parsing must reject anything that is not a well-formed blob: a missing space or NUL, a
size that is not a plain decimal number, a size that does not equal the number of content
bytes, or a type other than `blob`. All of these raise `CorruptObjectError`.

## The repository layout

```
<root>/objects/<first 2 hex digits of the id>/<remaining 38 hex digits>
```

Each object file contains the **zlib-compressed** serialized object.

* `init()` creates `<root>/objects`, including missing parent directories. It may be
  called on an existing repository.
* `object_path(id)` and every method taking an id throw `std::invalid_argument` for
  anything that is not exactly 40 lowercase hex digits (this also prevents paths such as
  `../../etc/passwd` from escaping the repository).
* `write(blob)` stores the blob and returns its id. Writing content that is already
  stored leaves the existing file untouched.
* `read(id)` returns the stored blob, or throws
  * `ObjectNotFoundError` if no object with that id is stored, or
  * `CorruptObjectError` if the file is not a complete zlib stream, does not contain a
    well-formed blob, or its content does **not hash to `id`**.
  It never returns partial or wrong data.
* `contains(id)` reports whether an object is stored.

## Building and testing

```
cmake -S . -B build
cmake --build build
ctest --test-dir build --output-on-failure
```

Requires a C++20 compiler, CMake 3.20+ and zlib. Inside AI OA Practice all of this is provided
by the execution image.
