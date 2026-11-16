#include "minigit/repository.hpp"

#include <fstream>
#include <iterator>
#include <stdexcept>
#include <utility>

#include "minigit/compression.hpp"
#include "minigit/errors.hpp"
#include "minigit/hash.hpp"

namespace fs = std::filesystem;

namespace minigit {

Repository::Repository(fs::path root) : root_(std::move(root)) {}

void Repository::init() const { fs::create_directories(objects_dir()); }

fs::path Repository::objects_dir() const { return root_ / "objects"; }

fs::path Repository::object_path(std::string_view id) const {
  if (!is_valid_object_id(id)) {
    throw std::invalid_argument("not a valid object id: " + std::string(id));
  }
  const std::string text(id);
  return objects_dir() / text.substr(0, 2) / text.substr(2);
}

std::string Repository::write(const Blob& blob) const {
  const std::string id = blob.id();
  const fs::path path = object_path(id);
  if (fs::exists(path)) return id;

  fs::create_directories(path.parent_path());
  const std::string compressed = deflate_bytes(blob.serialize());

  // Write to a temporary file and rename it into place, so a crash never leaves a
  // half-written object under its final name.
  fs::path temporary = path;
  temporary += ".tmp";
  {
    std::ofstream out(temporary, std::ios::binary | std::ios::trunc);
    out.write(compressed.data(), static_cast<std::streamsize>(compressed.size()));
    if (!out) throw MiniGitError("could not write object " + id);
  }
  fs::rename(temporary, path);
  return id;
}

Blob Repository::read(std::string_view id) const {
  const fs::path path = object_path(id);
  if (!fs::is_regular_file(path)) throw ObjectNotFoundError(std::string(id));

  std::ifstream in(path, std::ios::binary);
  if (!in) throw ObjectNotFoundError(std::string(id));
  const std::string compressed((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());

  std::string raw;
  try {
    raw = inflate_bytes(compressed);
  } catch (const std::runtime_error& error) {
    throw CorruptObjectError("object " + std::string(id) + " is corrupt: " + error.what());
  }

  Blob blob = Blob::from_object(raw);
  if (blob.id() != id) {
    throw CorruptObjectError("object " + std::string(id) + " is corrupt: its content hashes to " + blob.id());
  }
  return blob;
}

bool Repository::contains(std::string_view id) const { return fs::is_regular_file(object_path(id)); }

}  // namespace minigit
