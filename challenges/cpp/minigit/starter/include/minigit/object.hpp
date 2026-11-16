#pragma once

#include <string>
#include <string_view>

namespace minigit {

/// Object kinds. This educational store only implements blobs, but the on-disk format
/// is shared by every Git object type.
enum class ObjectType { Blob };

/// The type name used in the object header ("blob").
std::string_view type_name(ObjectType type);

/// A decoded object: its type and its raw content bytes.
struct ParsedObject {
  ObjectType type;
  std::string content;
};

/// Encode an object in Git's loose object format:
///
///     <type> SP <content size in decimal> NUL <content bytes>
///
/// e.g. the blob "hello" is the 12 bytes  "blob 5\0hello".
std::string serialize_object(ObjectType type, std::string_view content);

/// Decode bytes produced by serialize_object. Throws CorruptObjectError if `raw` is not
/// a well-formed object.
ParsedObject parse_object(std::string_view raw);

/// The object identifier: SHA-1 of the complete serialized object, header included.
std::string object_id(ObjectType type, std::string_view content);

}  // namespace minigit
