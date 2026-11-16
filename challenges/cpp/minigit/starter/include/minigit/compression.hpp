#pragma once

#include <string>
#include <string_view>

namespace minigit {

/// zlib-compress `data` (the format Git uses for loose objects).
std::string deflate_bytes(std::string_view data);

/// Decompress a complete zlib stream. Throws std::runtime_error if it is not one.
std::string inflate_bytes(std::string_view compressed);

}  // namespace minigit
