# Execution security

All candidate code - built-in challenges and imported repositories - runs in Docker
containers, never directly on the host. `execution/docker.ts` is the only module that
invokes Docker, always as `docker <argument array>` without a shell, so no candidate- or
manifest-controlled string is ever parsed by a shell.

## Container profile

Every test run starts a fresh container with:

| Control | Setting |
| --- | --- |
| Network | `--network none` |
| User | `--user 10001:10001` (non-root; the images also create this user) |
| Capabilities | `--cap-drop ALL` |
| Privilege escalation | `--security-opt no-new-privileges` |
| Root filesystem | `--read-only` |
| Source | bind mount at `/workspace`, `readonly` |
| Writable space | `--tmpfs /tmp` (256 MB, `nosuid,nodev`); build output and reports live there |
| Memory | `--memory` = `--memory-swap` = challenge limit (default 512 MB) |
| CPU | `--cpus` (default 1) |
| Processes | `--pids-limit` (default 64) |
| Files | `--ulimit nofile=1024:1024`, `--ulimit core=0` |
| Init | `--init`, so signals reach the test processes and zombies are reaped |
| Docker socket | never mounted |
| Labels | `oaPractice.managed=true`, session id, start time |

## Time limits

- **Per test case**: pytest-timeout, `node --test --test-timeout`, and a watchdog in the
  C++ harness (`RJ_CASE_TIMEOUT_MS`).
- **Per suite**: GNU `timeout` around each phase inside the container (CTest also gets
  `--timeout`).
- **Build**: a separate limit for CMake configure and build.
- **Whole container**: a hard deadline enforced from the host with `docker kill`.

Limits come from the manifest and are clamped to administrator maximums in settings
(`execution.maxLimits`; defaults: 2 GB, 2 CPUs, 120 s per suite, 300 s build, 256 PIDs).

## Output handling

Runner scripts print phase markers that include a random per-run nonce, so test output
cannot forge them. JUnit reports are base64-encoded between markers. Output is sanitised
(terminal escapes and control characters removed, container paths shortened) and bounded
in size. Output of the evaluation suite is never streamed or shown to the candidate.

## Cleanup

Containers are removed with `docker rm --force` in a `finally` block after every run,
including timeouts, crashes and cancellation. When the extension starts it removes
AI OA Practice-labelled containers older than 20 minutes and stale staging directories left by
a crashed process. Evaluation always runs on a staging copy in AI OA Practice's `tmp/`, which is
deleted afterwards.

## No dependency installation at run time

Images are built once with pinned tools (pytest 8.3.4, pytest-timeout 2.3.1, ruff 0.8.4;
base images `alpine:3.21`, `python:3.12-slim-bookworm`, `node:22-alpine`). Test runs have
no network, so nothing is downloaded and no install scripts run. Imported repositories must
vendor their dependencies; AI OA Practice says so before the first run and asks for
confirmation that the repository is trusted.

## Other safeguards

- Manifests cannot contain commands; runner profiles are an allowlist.
- Manifest and import paths are validated to stay inside their roots (no `..`, absolute
  paths, drive letters or escaping symlinks); symlinks are never copied into workspaces.
- Workspace deletion and reset only operate inside the workspaces directory.
- Git is run with `GIT_TERMINAL_PROMPT=0` except for cloning, which may use the system
  credential helper. AI OA Practice never stores credentials and never runs `git push`;
  workspaces have no remotes.
- GitHub URLs and refs are validated before cloning, and clones use
  `protocol.file.allow=never` with hooks disabled.
- VS Code workspace trust: running tests from an untrusted window asks for confirmation.

## Limitations

**Docker is not a perfect security boundary.** Containers share the host kernel; a kernel
or container-runtime vulnerability can allow an escape, and on Docker Desktop the Linux VM
is the boundary. AI OA Practice is a locally controlled educational environment, not a hardened
multi-tenant execution service. Do not run untrusted imported repositories; for stronger
isolation, run Docker inside a VM or use a runtime such as gVisor.

The memory limit applies to the whole container; a process killed by the kernel's OOM
killer is reported as `memory-limit`.
