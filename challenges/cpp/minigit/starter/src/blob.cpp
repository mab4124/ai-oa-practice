#include "minigit/blob.hpp"

#include <utility>

#include "minigit/hash.hpp"
#include "minigit/object.hpp"

namespace minigit {

Blob::Blob(std::string data) : data_(std::move(data)) {}

Blob Blob::from_object(std::string_view raw) {
  ParsedObject parsed = parse_object(raw);
  return Blob(std::move(parsed.content));
}

std::string Blob::serialize() const { return serialize_object(ObjectType::Blob, data_); }

std::string Blob::id() const { return sha1_hex(data_); }

}  // namespace minigit
