#include <string>

#include "minigit/hash.hpp"
#include "rj_test.hpp"

using minigit::is_valid_object_id;
using minigit::sha1_hex;

RJ_TEST(sha1_of_empty_input) { RJ_CHECK_EQ(sha1_hex(""), std::string("da39a3ee5e6b4b0d3255bfef95601890afd80709")); }

RJ_TEST(sha1_matches_published_test_vectors) {
  RJ_CHECK_EQ(sha1_hex("abc"), std::string("a9993e364706816aba3e25717850c26c9cd0d89d"));
  RJ_CHECK_EQ(sha1_hex("The quick brown fox jumps over the lazy dog"), std::string("2fd4e1c67a2d28fced849ee1bb76e7391b93eb12"));
  RJ_CHECK_EQ(sha1_hex(std::string(1000000, 'a')), std::string("34aa973cd4c4daa4f61eeb2bdbad27316534016f"));
}

RJ_TEST(sha1_is_binary_safe) {
  const std::string with_nul("a\0b", 3);
  RJ_CHECK(sha1_hex(with_nul) != sha1_hex("a"));
  RJ_CHECK_EQ(sha1_hex(with_nul).size(), std::size_t{40});
}

RJ_TEST(object_id_validation) {
  RJ_CHECK(is_valid_object_id("3b18e512dba79e4c8300dd08aeb37f8e728b8dad"));
  RJ_CHECK(!is_valid_object_id("3B18E512DBA79E4C8300DD08AEB37F8E728B8DAD"));
  RJ_CHECK(!is_valid_object_id("3b18e512"));
  RJ_CHECK(!is_valid_object_id("../../../../etc/passwd/xxxxxxxxxxxxxxxxxxx"));
  RJ_CHECK(!is_valid_object_id(""));
}

RJ_MAIN
