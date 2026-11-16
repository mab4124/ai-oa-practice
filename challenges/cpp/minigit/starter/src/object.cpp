#include "minigit/object.hpp"

#include <cstring>

#include "minigit/errors.hpp"
#include "minigit/hash.hpp"

namespace minigit {

std::string_view type_name(ObjectType type) {
  switch (type) {
    case ObjectType::Blob:
      return "blob";
  }
  return "unknown";
}

std::string serialize_object(ObjectType type, std::string_view content) {
  std::string header(type_name(type));
  header += " ";
  header += std::to_string(std::strlen(content.data()));
  header += "\0";
  return header + std::string(content);
}

ParsedObject parse_object(std::string_view raw) {
  const auto space = raw.find(' ');
  const auto nul = raw.find('\0');
  if (space == std::string_view::npos || nul == std::string_view::npos || nul < space) {
    throw CorruptObjectError("malformed object header");
  }
  ParsedObject parsed{ObjectType::Blob, std::string(raw.substr(nul + 1).data())};
  return parsed;
}

std::string object_id(ObjectType type, std::string_view content) { return sha1_hex(serialize_object(type, content)); }

}  // namespace minigit
