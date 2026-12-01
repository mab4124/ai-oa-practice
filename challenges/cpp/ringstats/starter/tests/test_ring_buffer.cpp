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

RJ_TEST(zero_capacity_is_rejected) { RJ_CHECK_THROWS(RingBuffer(0), std::invalid_argument); }

RJ_TEST(keeps_values_in_insertion_order_before_it_fills) {
  RingBuffer buffer(5);
  buffer.push(1);
  buffer.push(2);
  buffer.push(3);

  RJ_CHECK_EQ(buffer.size(), std::size_t{3});
  RJ_CHECK(!buffer.full());
  RJ_CHECK_EQ(buffer.oldest(), 1.0);
  CHECK_VALUES(buffer.to_vector(), {1, 2, 3});
}

RJ_TEST(newest_is_the_last_pushed_value) {
  RingBuffer buffer(4);
  buffer.push(10);
  buffer.push(20);

  RJ_CHECK_EQ(buffer.newest(), 20.0);
}

RJ_TEST(full_buffer_overwrites_the_oldest_value) {
  RingBuffer buffer(3);
  buffer.push(1);
  buffer.push(2);
  buffer.push(3);

  const std::optional<double> evicted = buffer.push(4);

  RJ_CHECK(evicted.has_value());
  RJ_CHECK_EQ(*evicted, 1.0);
  RJ_CHECK_EQ(buffer.size(), std::size_t{3});
  RJ_CHECK(buffer.full());
  CHECK_VALUES(buffer.to_vector(), {2, 3, 4});
}

RJ_TEST(at_counts_from_the_oldest_value_after_wrap_around) {
  RingBuffer buffer(4);
  for (int value = 1; value <= 6; ++value) buffer.push(value);

  RJ_CHECK_EQ(buffer.at(0), 3.0);
  RJ_CHECK_EQ(buffer.at(1), 4.0);
  RJ_CHECK_EQ(buffer.at(2), 5.0);
  RJ_CHECK_EQ(buffer.at(3), 6.0);
}

RJ_TEST(pop_oldest_removes_values_in_fifo_order) {
  RingBuffer buffer(3);
  buffer.push(7);
  buffer.push(8);

  RJ_CHECK_EQ(buffer.pop_oldest(), 7.0);
  RJ_CHECK_EQ(buffer.pop_oldest(), 8.0);
  RJ_CHECK(buffer.empty());
}

RJ_TEST(pop_oldest_on_an_empty_buffer_throws) {
  RingBuffer buffer(2);
  RJ_CHECK_THROWS(buffer.pop_oldest(), EmptyBufferError);
  RJ_CHECK_EQ(buffer.size(), std::size_t{0});
}

RJ_TEST(reject_policy_throws_when_full) {
  RingBuffer buffer(2, OverflowPolicy::Reject);
  buffer.push(1);
  buffer.push(2);

  RJ_CHECK_THROWS(buffer.push(3), BufferFullError);
}

RJ_TEST(clear_empties_the_buffer) {
  RingBuffer buffer(3);
  buffer.push(1);
  buffer.push(2);
  buffer.clear();

  RJ_CHECK(buffer.empty());
  RJ_CHECK_EQ(buffer.capacity(), std::size_t{3});
  RJ_CHECK_THROWS(buffer.oldest(), EmptyBufferError);
}

RJ_MAIN
