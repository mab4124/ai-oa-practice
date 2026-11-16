#include <string>

#include "minigit/blob.hpp"
#include "minigit/errors.hpp"
#include "minigit/object.hpp"
#include "rj_test.hpp"
#include "test_support.hpp"

using minigit::Blob;
using minigit::CorruptObjectError;
using minigit::ObjectType;
using test_support::bytes;

RJ_TEST(serialized_header_uses_the_decimal_byte_count) {
  const std::string data(1234, '\0');
  const std::string serialized = minigit::serialize_object(ObjectType::Blob, data);

  RJ_CHECK_EQ(serialized.substr(0, 10), bytes("blob 1234\0"));
  RJ_CHECK_EQ(serialized.size(), std::size_t{10 + 1234});
}

RJ_TEST(serialize_works_on_views_that_are_not_nul_terminated) {
  const std::string text = "hello world";
  const std::string_view hello(text.data(), 5);

  RJ_CHECK_EQ(minigit::serialize_object(ObjectType::Blob, hello), bytes("blob 5\0hello"));
}

RJ_TEST(object_id_hashes_header_and_content) {
  RJ_CHECK_EQ(minigit::object_id(ObjectType::Blob, "hello"), std::string("b6fc4c620b67d95f953a5c1c1230aaab5db5a1b0"));
  RJ_CHECK_EQ(Blob("test content\n").id(), std::string("d670460b4b4aece5915caf5c68d12f560a9fe3e4"));
}

RJ_TEST(parse_returns_content_with_embedded_nul_bytes) {
  const auto parsed = minigit::parse_object(bytes("blob 4\0\0ab\0"));
  RJ_CHECK_EQ(parsed.content, bytes("\0ab\0"));
}

RJ_TEST(parse_accepts_the_empty_blob) {
  RJ_CHECK_EQ(minigit::parse_object(bytes("blob 0\0")).content, std::string());
}

RJ_TEST(parse_rejects_malformed_objects) {
  RJ_CHECK_THROWS(minigit::parse_object(""), CorruptObjectError);
  RJ_CHECK_THROWS(minigit::parse_object("blob 5 hello"), CorruptObjectError);
  RJ_CHECK_THROWS(minigit::parse_object(bytes("blob\0hello")), CorruptObjectError);
  RJ_CHECK_THROWS(minigit::parse_object(bytes("blob \0")), CorruptObjectError);
  RJ_CHECK_THROWS(minigit::parse_object(bytes("blob 5x\0hello")), CorruptObjectError);
  RJ_CHECK_THROWS(minigit::parse_object(bytes("blob -1\0")), CorruptObjectError);
}

RJ_TEST(parse_rejects_a_size_that_does_not_match) {
  RJ_CHECK_THROWS(minigit::parse_object(bytes("blob 6\0hello")), CorruptObjectError);
  RJ_CHECK_THROWS(minigit::parse_object(bytes("blob 4\0hello")), CorruptObjectError);
}

RJ_TEST(parse_rejects_other_object_types) {
  RJ_CHECK_THROWS(minigit::parse_object(bytes("tree 5\0hello")), CorruptObjectError);
  RJ_CHECK_THROWS(Blob::from_object(bytes("commit 1\0x")), CorruptObjectError);
}

RJ_TEST(every_byte_value_survives_serialization) {
  std::string all;
  for (int i = 0; i < 256; ++i) all.push_back(static_cast<char>(i));

  RJ_CHECK(Blob::from_object(Blob(all).serialize()).data() == all);
}

RJ_MAIN
