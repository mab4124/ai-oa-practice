#include "minigit/compression.hpp"

#include <stdexcept>
#include <zlib.h>

namespace minigit {

std::string deflate_bytes(std::string_view data) {
  uLongf bound = compressBound(static_cast<uLong>(data.size()));
  std::string out(bound, '\0');
  const int status = compress2(reinterpret_cast<Bytef*>(out.data()), &bound, reinterpret_cast<const Bytef*>(data.data()),
                               static_cast<uLong>(data.size()), Z_BEST_SPEED);
  if (status != Z_OK) throw std::runtime_error("zlib compression failed");
  out.resize(bound);
  return out;
}

std::string inflate_bytes(std::string_view compressed) {
  z_stream stream{};
  if (inflateInit(&stream) != Z_OK) throw std::runtime_error("zlib initialisation failed");

  stream.next_in = reinterpret_cast<Bytef*>(const_cast<char*>(compressed.data()));
  stream.avail_in = static_cast<uInt>(compressed.size());

  std::string out;
  char buffer[16384];
  int status = Z_OK;
  // Keep going until zlib reports the end of the stream: a full output buffer can leave
  // pending output even after every input byte has been consumed.
  while (status != Z_STREAM_END) {
    stream.next_out = reinterpret_cast<Bytef*>(buffer);
    stream.avail_out = sizeof(buffer);
    status = inflate(&stream, Z_NO_FLUSH);
    const std::size_t produced = sizeof(buffer) - stream.avail_out;
    if (status == Z_BUF_ERROR && stream.avail_in == 0 && produced == 0) {
      inflateEnd(&stream);
      throw std::runtime_error("truncated zlib data");
    }
    if (status != Z_OK && status != Z_STREAM_END && status != Z_BUF_ERROR) {
      inflateEnd(&stream);
      throw std::runtime_error("invalid zlib data");
    }
    out.append(buffer, produced);
  }
  const bool trailing = stream.avail_in != 0;
  inflateEnd(&stream);
  if (trailing) throw std::runtime_error("unexpected data after the zlib stream");
  return out;
}

}  // namespace minigit
