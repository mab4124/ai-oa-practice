#pragma once

#include <filesystem>
#include <string>
#include <string_view>

#include "minigit/blob.hpp"

namespace minigit {

/// A content-addressed object store laid out like Git's loose objects:
///
///     <root>/objects/<first 2 hex digits of the id>/<remaining 38 hex digits>
///
/// Each file holds the zlib-compressed serialized object.
class Repository {
 public:
  /// `root` is the repository directory (the equivalent of ".git").
  explicit Repository(std::filesystem::path root);

  /// Create the repository directories, including any missing parent directories.
  /// Calling init on an existing repository is harmless.
  void init() const;

  const std::filesystem::path& root() const { return root_; }
  std::filesystem::path objects_dir() const;

  /// Where the object `id` is stored. Throws std::invalid_argument for anything that is
  /// not a valid object id.
  std::filesystem::path object_path(std::string_view id) const;

  /// Store a blob and return its id. Storing the same content again is a no-op.
  std::string write(const Blob& blob) const;

  /// Load the blob with this id.
  /// Throws ObjectNotFoundError if it is not stored, and CorruptObjectError if the stored
  /// data cannot be decoded or does not hash to `id`.
  Blob read(std::string_view id) const;

  bool contains(std::string_view id) const;

 private:
  std::filesystem::path root_;
};

}  // namespace minigit
