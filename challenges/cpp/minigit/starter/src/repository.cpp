#include "minigit/repository.hpp"

#include <fstream>
#include <iterator>
#include <utility>

#include "minigit/compression.hpp"
#include "minigit/errors.hpp"

namespace fs = std::filesystem;

namespace minigit {

Repository::Repository(fs::path root) : root_(std::move(root)) {}

void Repository::init() const {
  fs::create_directory(root_);
  fs::create_directory(objects_dir());
}

fs::path Repository::objects_dir() const { return root_ / "objects"; }

fs::path Repository::object_path(std::string_view id) const {
  const std::string text(id);
  return objects_dir() / text.substr(0, 2) / text.substr(3);
}

std::string Repository::write(const Blob& blob) const {
  const std::string id = blob.id();
  const fs::path path = object_path(id);
  if (fs::exists(path)) return id;

  fs::create_directories(path.parent_path());
  std::ofstream out(path, std::ios::binary | std::ios::trunc);
  const std::string compressed = deflate_bytes(blob.serialize());
  out.write(compressed.data(), static_cast<std::streamsize>(compressed.size()));
  return id;
}

Blob Repository::read(std::string_view id) const {
  const fs::path path = object_path(id);
  std::ifstream in(path, std::ios::binary);
  if (!in) return Blob();

  const std::string compressed((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
  return Blob::from_object(inflate_bytes(compressed));
}

bool Repository::contains(std::string_view id) const { return fs::exists(object_path(id)); }

}  // namespace minigit
