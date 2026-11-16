#pragma once

#include <stdexcept>
#include <string>

namespace minigit {

/// Base class for every error MiniGit reports on purpose.
class MiniGitError : public std::runtime_error {
 public:
  using std::runtime_error::runtime_error;
};

/// The requested object is not in the repository.
class ObjectNotFoundError : public MiniGitError {
 public:
  explicit ObjectNotFoundError(const std::string& id) : MiniGitError("object not found: " + id) {}
};

/// A stored object could not be decoded, or does not match its identifier.
class CorruptObjectError : public MiniGitError {
 public:
  using MiniGitError::MiniGitError;
};

}  // namespace minigit
