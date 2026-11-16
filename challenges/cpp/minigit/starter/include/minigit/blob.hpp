#pragma once

#include <cstddef>
#include <string>
#include <string_view>

namespace minigit {

/// A blob: an arbitrary sequence of bytes (file contents). Blobs are binary-safe:
/// content may contain NUL bytes and any other byte value.
class Blob {
 public:
  Blob() = default;
  explicit Blob(std::string data);

  /// Decode a serialized object. Throws CorruptObjectError if it is not a valid blob.
  static Blob from_object(std::string_view raw);

  const std::string& data() const { return data_; }
  std::size_t size() const { return data_.size(); }

  /// The serialized form: "blob <size>\0<data>".
  std::string serialize() const;

  /// The blob's object identifier. Identical content always yields the same id, and the
  /// id matches `git hash-object` for the same bytes.
  std::string id() const;

  bool operator==(const Blob& other) const = default;

 private:
  std::string data_;
};

}  // namespace minigit
