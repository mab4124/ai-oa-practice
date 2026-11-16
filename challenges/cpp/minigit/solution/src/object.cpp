#include "minigit/object.hpp"

#include <charconv>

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
  std::string out(type_name(type));
  out += ' ';
  out += std::to_string(content.size());
  out += '\0';
  out.append(content.data(), content.size());
  return out;
}

ParsedObject parse_object(std::string_view raw) {
  const auto space = raw.find(' ');
  const auto nul = raw.find('\0');
  if (space == std::string_view::npos || nul == std::string_view::npos || nul < space) {
    throw CorruptObjectError("malformed object header");
  }

  const std::string_view type = raw.substr(0, space);
  if (type != type_name(ObjectType::Blob)) {
    throw CorruptObjectError("unsupported object type: " + std::string(type));
  }

  const std::string_view size_text = raw.substr(space + 1, nul - space - 1);
  std::size_t declared = 0;
  const auto [end, error] = std::from_chars(size_text.data(), size_text.data() + size_text.size(), declared);
  if (size_text.empty() || error != std::errc() || end != size_text.data() + size_text.size()) {
    throw CorruptObjectError("invalid object size");
  }

  const std::string_view content = raw.substr(nul + 1);
  if (content.size() != declared) {
    throw CorruptObjectError("object size does not match its header");
  }
  return ParsedObject{ObjectType::Blob, std::string(content)};
}

std::string object_id(ObjectType type, std::string_view content) { return sha1_hex(serialize_object(type, content)); }

}  // namespace minigit
