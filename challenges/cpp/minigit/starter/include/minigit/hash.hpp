#pragma once

#include <string>
#include <string_view>

namespace minigit {

/// SHA-1 of `data` as 40 lowercase hexadecimal characters.
std::string sha1_hex(std::string_view data);

/// True if `id` looks like an object identifier: exactly 40 lowercase hex characters.
bool is_valid_object_id(std::string_view id);

}  // namespace minigit
