#include <string>

#include "minigit/blob.hpp"
#include "minigit/object.hpp"
#include "rj_test.hpp"
#include "test_support.hpp"

using minigit::Blob;
using test_support::bytes;

RJ_TEST(serialized_blob_uses_the_git_object_format) {
  RJ_CHECK_EQ(Blob("hello").serialize(), bytes("blob 5\0hello"));
}

RJ_TEST(serialized_length_counts_every_byte) {
  const std::string data = bytes("a\0b\0c");
  const std::string serialized = Blob(data).serialize();

  RJ_CHECK_EQ(serialized, bytes("blob 5\0a\0b\0c"));
  RJ_CHECK_EQ(serialized.size(), std::size_t{12});
}

RJ_TEST(blob_ids_match_git_hash_object) {
  // Reference values from `printf '...' | git hash-object --stdin`.
  RJ_CHECK_EQ(Blob("").id(), std::string("e69de29bb2d1d6434b8b29ae775ad8c2e48c5391"));
  RJ_CHECK_EQ(Blob("hello world\n").id(), std::string("3b18e512dba79e4c8300dd08aeb37f8e728b8dad"));
  RJ_CHECK_EQ(Blob(bytes("a\0b\0c")).id(), std::string("9583496fd9b881325fc7085e7d6b84ca0573355d"));
}

RJ_TEST(identical_content_has_identical_ids) {
  RJ_CHECK_EQ(Blob("same bytes").id(), Blob(std::string("same ") + "bytes").id());
}

RJ_TEST(different_content_has_different_ids) {
  RJ_CHECK(Blob("version 1").id() != Blob("version 2").id());
  RJ_CHECK(Blob("").id() != Blob(std::string(1, '\0')).id());
}

RJ_TEST(blob_round_trips_through_its_serialized_form) {
  const Blob original(bytes("binary\0\xff\x01 data"));
  RJ_CHECK(Blob::from_object(original.serialize()) == original);
}

RJ_MAIN
