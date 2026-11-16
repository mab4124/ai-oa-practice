#include <filesystem>
#include <stdexcept>
#include <string>

#include "minigit/compression.hpp"
#include "minigit/errors.hpp"
#include "minigit/object.hpp"
#include "minigit/repository.hpp"
#include "rj_test.hpp"
#include "test_support.hpp"

using minigit::Blob;
using minigit::CorruptObjectError;
using minigit::Repository;
using test_support::TempDir;
using test_support::bytes;

namespace {

Repository fresh_repo(const TempDir& dir) {
  Repository repo(dir.path() / ".minigit");
  repo.init();
  return repo;
}

std::string every_byte_value(std::size_t length) {
  std::string data(length, '\0');
  for (std::size_t i = 0; i < length; ++i) data[i] = static_cast<char>((i * 31 + 7) % 256);
  return data;
}

}  // namespace

RJ_TEST(stored_file_is_the_zlib_compressed_object) {
  TempDir dir;
  Repository repo = fresh_repo(dir);
  const std::string id = repo.write(Blob(bytes("x\0y")));

  const std::string on_disk = test_support::read_file(repo.object_path(id));

  RJ_CHECK_EQ(minigit::inflate_bytes(on_disk), bytes("blob 3\0x\0y"));
}

RJ_TEST(large_binary_blob_round_trips) {
  TempDir dir;
  Repository repo = fresh_repo(dir);
  const std::string data = every_byte_value(1 << 20);

  const std::string id = repo.write(Blob(data));
  const Blob loaded = repo.read(id);

  RJ_CHECK_EQ(loaded.size(), data.size());
  RJ_CHECK(loaded.data() == data);
}

RJ_TEST(highly_compressible_blob_round_trips) {
  TempDir dir;
  Repository repo = fresh_repo(dir);
  const std::string data(300000, 'z');

  const std::string id = repo.write(Blob(data));

  RJ_CHECK(repo.read(id).data() == data);
}

RJ_TEST(writing_the_same_content_twice_is_idempotent) {
  TempDir dir;
  Repository repo = fresh_repo(dir);
  const std::string first = repo.write(Blob("same"));
  const std::string before = test_support::read_file(repo.object_path(first));

  const std::string second = repo.write(Blob("same"));

  RJ_CHECK_EQ(first, second);
  RJ_CHECK(test_support::read_file(repo.object_path(second)) == before);
}

RJ_TEST(objects_written_by_one_instance_are_readable_by_another) {
  TempDir dir;
  std::string id;
  {
    Repository writer(dir.path() / ".minigit");
    writer.init();
    id = writer.write(Blob("persisted"));
  }
  Repository reader(dir.path() / ".minigit");

  RJ_CHECK_EQ(reader.read(id).data(), std::string("persisted"));
}

RJ_TEST(many_objects_share_fan_out_directories) {
  TempDir dir;
  Repository repo = fresh_repo(dir);
  for (int i = 0; i < 300; ++i) {
    const std::string content = "object number " + std::to_string(i);
    const std::string id = repo.write(Blob(content));
    RJ_CHECK_EQ(repo.object_path(id).parent_path().filename().string(), id.substr(0, 2));
    RJ_CHECK_EQ(repo.object_path(id).filename().string(), id.substr(2));
    RJ_CHECK_EQ(repo.read(id).data(), content);
  }
}

RJ_TEST(truncated_object_file_is_reported_as_corrupt) {
  TempDir dir;
  Repository repo = fresh_repo(dir);
  const std::string id = repo.write(Blob(every_byte_value(5000)));
  const std::string full = test_support::read_file(repo.object_path(id));

  test_support::write_file(repo.object_path(id), full.substr(0, full.size() / 2));

  RJ_CHECK_THROWS(repo.read(id), CorruptObjectError);
}

RJ_TEST(empty_object_file_is_reported_as_corrupt) {
  TempDir dir;
  Repository repo = fresh_repo(dir);
  const std::string id = repo.write(Blob("soon empty"));

  test_support::write_file(repo.object_path(id), "");

  RJ_CHECK_THROWS(repo.read(id), CorruptObjectError);
}

RJ_TEST(object_whose_content_does_not_match_its_id_is_corrupt) {
  TempDir dir;
  Repository repo = fresh_repo(dir);
  const std::string id = repo.write(Blob("original"));

  // A perfectly well-formed object, but stored under the wrong name.
  test_support::write_file(repo.object_path(id), minigit::deflate_bytes(Blob("tampered").serialize()));

  RJ_CHECK_THROWS(repo.read(id), CorruptObjectError);
}

RJ_TEST(object_with_wrong_declared_size_is_corrupt) {
  TempDir dir;
  Repository repo = fresh_repo(dir);
  const std::string id = repo.write(Blob("abc"));

  test_support::write_file(repo.object_path(id), minigit::deflate_bytes(bytes("blob 7\0abc")));

  RJ_CHECK_THROWS(repo.read(id), CorruptObjectError);
}

RJ_TEST(invalid_ids_are_rejected_before_touching_the_filesystem) {
  TempDir dir;
  Repository repo = fresh_repo(dir);

  RJ_CHECK_THROWS(repo.object_path("../../../../../../../../../../etc/passwd"), std::invalid_argument);
  RJ_CHECK_THROWS(repo.read("abc"), std::invalid_argument);
  RJ_CHECK_THROWS(repo.read("3B18E512DBA79E4C8300DD08AEB37F8E728B8DAD"), std::invalid_argument);
  RJ_CHECK_THROWS(repo.contains("not-an-id"), std::invalid_argument);
}

RJ_MAIN
