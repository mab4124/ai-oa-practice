#include <optional>
#include <stdexcept>

#include "ringstats/errors.hpp"
#include "ringstats/ring_buffer.hpp"
#include "rj_test.hpp"
#include "test_support.hpp"

using ringstats::BufferFullError;
using ringstats::EmptyBufferError;
using ringstats::OverflowPolicy;
using ringstats::RingBuffer;

RJ_TEST(capacity_one_keeps_only_the_newest_value) {
  RingBuffer buffer(1);
  RJ_CHECK(!buffer.push(5).has_value());
  const std::optional<double> evicted = buffer.push(6);

  RJ_CHECK(evicted.has_value());
  RJ_CHECK_EQ(*evicted, 5.0);
  RJ_CHECK_EQ(buffer.size(), std::size_t{1});
  RJ_CHECK_EQ(buffer.oldest(), 6.0);
  RJ_CHECK_EQ(buffer.newest(), 6.0);
}

RJ_TEST(long_sequences_wrap_around_many_times) {
  RingBuffer buffer(7);
  for (int value = 1; value <= 100; ++value) buffer.push(value);

  RJ_CHECK_EQ(buffer.size(), std::size_t{7});
  CHECK_VALUES(buffer.to_vector(), {94, 95, 96, 97, 98, 99, 100});
  RJ_CHECK_EQ(buffer.oldest(), 94.0);
  RJ_CHECK_EQ(buffer.newest(), 100.0);
}

RJ_TEST(size_never_exceeds_capacity) {
  RingBuffer buffer(3);
  for (int value = 0; value < 10; ++value) {
    buffer.push(value);
    RJ_CHECK(buffer.size() <= buffer.capacity());
  }
  RJ_CHECK(buffer.full());
}

RJ_TEST(push_returns_an_evicted_value_only_when_full) {
  RingBuffer buffer(2);
  RJ_CHECK(!buffer.push(1).has_value());
  RJ_CHECK(!buffer.push(2).has_value());
  const std::optional<double> first = buffer.push(3);
  const std::optional<double> second = buffer.push(4);

  RJ_CHECK(first.has_value() && *first == 1.0);
  RJ_CHECK(second.has_value() && *second == 2.0);
}

RJ_TEST(index_equal_to_size_is_out_of_range) {
  RingBuffer buffer(4);
  buffer.push(1);
  buffer.push(2);

  RJ_CHECK_EQ(buffer.at(1), 2.0);
  RJ_CHECK_THROWS(buffer.at(2), std::out_of_range);
  RJ_CHECK_THROWS(RingBuffer(3).at(0), std::out_of_range);
}

RJ_TEST(newest_and_oldest_of_an_empty_buffer_throw) {
  RingBuffer buffer(3);
  RJ_CHECK_THROWS(buffer.newest(), EmptyBufferError);
  RJ_CHECK_THROWS(buffer.oldest(), EmptyBufferError);
  buffer.push(1);
  buffer.pop_oldest();
  RJ_CHECK_THROWS(buffer.newest(), EmptyBufferError);
}

RJ_TEST(reject_policy_leaves_the_contents_unchanged) {
  RingBuffer buffer(3, OverflowPolicy::Reject);
  buffer.push(1);
  buffer.push(2);
  buffer.push(3);

  RJ_CHECK_THROWS(buffer.push(4), BufferFullError);
  RJ_CHECK_EQ(buffer.size(), std::size_t{3});
  CHECK_VALUES(buffer.to_vector(), {1, 2, 3});
  buffer.pop_oldest();
  buffer.push(4);
  CHECK_VALUES(buffer.to_vector(), {2, 3, 4});
}

RJ_TEST(popping_and_pushing_reuses_slots_across_the_boundary) {
  RingBuffer buffer(3);
  buffer.push(1);
  buffer.push(2);
  buffer.push(3);
  RJ_CHECK_EQ(buffer.pop_oldest(), 1.0);
  RJ_CHECK_EQ(buffer.pop_oldest(), 2.0);
  buffer.push(4);
  buffer.push(5);

  CHECK_VALUES(buffer.to_vector(), {3, 4, 5});
  RJ_CHECK_EQ(buffer.newest(), 5.0);
  RJ_CHECK_EQ(buffer.at(2), 5.0);
}

RJ_MAIN
