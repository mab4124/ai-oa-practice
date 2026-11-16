"""Exceptions raised by EventHub."""


class EventHubError(Exception):
    """Base class for every EventHub error."""


class UnknownGroupError(EventHubError, KeyError):
    """A consumer group was referenced before being created."""

    def __init__(self, group: str) -> None:
        super().__init__(group)
        self.group = group

    def __str__(self) -> str:
        return f"unknown consumer group: {self.group!r}"


class GroupExistsError(EventHubError, ValueError):
    """A consumer group with that name already exists."""

    def __init__(self, group: str) -> None:
        super().__init__(f"consumer group already exists: {group!r}")
        self.group = group
