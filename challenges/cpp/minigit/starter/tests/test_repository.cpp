#include <filesystem>
#include <string>

#include "minigit/errors.hpp"
#include "minigit/repository.hpp"
#include "rj_test.hpp"
#include "test_support.hpp"

using minigit::Blob;
using minigit::Repository;
using test_support::TempDir;
using test_support::bytes;

RJ_TEST(stores_and_retrieves_a_text_blob) {
  TempDir dir;
  Repository repo(dir.path() / ".minigit");
  repo.init();

  const std::string id = repo.write(Blob("hello world\n"));

  RJ_CHECK_EQ(id, std::string("3b18e512dba79e4c8300dd08aeb37f8e728b8dad"));
  RJ_CHECK(repo.contains(id));
  RJ_CHECK_EQ(repo.read(id).data(), std::string("hello world\n"));
}

RJ_TEST(stores_and_retrieves_a_binary_blob_with_nul_bytes) {
  TempDir dir;
  Repository repo(dir.path() / ".minigit");
  repo.init();
  const std::string data = bytes("\0\x01\x02 header\0\0 \xfe\xff trailer\0");

  const std::string id = repo.write(Blob(data));

  RJ_CHECK_EQ(repo.read(id).size(), data.size());
  RJ_CHECK(repo.read(id).data() == data);
}

RJ_TEST(stores_the_empty_blob) {
  TempDir dir;
  Repository repo(dir.path() / ".minigit");
  repo.init();

  const std::string id = repo.write(Blob(""));

  RJ_CHECK_EQ(id, std::string("e69de29bb2d1d6434b8b29ae775ad8c2e48c5391"));
  RJ_CHECK_EQ(repo.read(id).size(), std::size_t{0});
}

RJ_TEST(objects_are_stored_at_content_addressed_paths) {
  TempDir dir;
  Repository repo(dir.path() / ".minigit");
  repo.init();

  repo.write(Blob("hello world\n"));

  const auto expected = dir.path() / ".minigit" / "objects" / "3b" / "18e512dba79e4c8300dd08aeb37f8e728b8dad";
  RJ_CHECK(std::filesystem::is_regular_file(expected));
  RJ_CHECK(repo.object_path("3b18e512dba79e4c8300dd08aeb37f8e728b8dad") == expected);
}

RJ_TEST(init_creates_missing_parent_directories) {
  TempDir dir;
  Repository repo(dir.path() / "projects" / "demo" / ".minigit");

  repo.init();
  repo.init();

  RJ_CHECK(std::filesystem::is_directory(repo.objects_dir()));
}

RJ_TEST(reading_a_corrupted_object_throws_corrupt_object_error) {
  TempDir dir;
  Repository repo(dir.path() / ".minigit");
  repo.init();
  const std::string id = repo.write(Blob("important data"));

  test_support::write_file(repo.object_path(id), "this is not zlib data");

  RJ_CHECK_THROWS(repo.read(id), minigit::CorruptObjectError);
}

RJ_TEST(reading_a_missing_object_throws_object_not_found) {
  TempDir dir;
  Repository repo(dir.path() / ".minigit");
  repo.init();

  RJ_CHECK_THROWS(repo.read("0123456789abcdef0123456789abcdef01234567"), minigit::ObjectNotFoundError);
  RJ_CHECK(!repo.contains("0123456789abcdef0123456789abcdef01234567"));
}

RJ_MAIN
