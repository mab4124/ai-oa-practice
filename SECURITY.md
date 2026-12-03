# Security

## Reporting a vulnerability

Please report security problems privately through GitHub's **Report a vulnerability**
button on the repository's Security tab, rather than in a public issue. Include steps to
reproduce and the affected version. We aim to respond within a week.

## Threat model

AI OA Practice is a **local, single-user practice tool**. It protects you against:

- accidental damage from the code you or an imported repository run (sandboxed execution
  with no network and resource limits),
- path traversal and command injection through challenge manifests, imported
  repositories, test output or model output,
- your code or secrets leaving the machine (no telemetry, loopback-only AI endpoint,
  secret files excluded from the tutor),
- accidental exposure of hidden evaluation tests and reference solutions through normal
  workflows.

It does **not** protect against:

- a determined attacker escaping a Docker container through a kernel or runtime
  vulnerability - Docker is not a perfect security boundary;
- the machine's owner reading evaluation tests or solutions from disk, querying Ollama
  directly, or modifying AI OA Practice - nothing on a machine you control can be secret from
  you;
- malicious repositories you choose to trust and run.

## Known limitations

- Containers share the host kernel. For untrusted code, add a VM or a sandboxed runtime.
- The tutor's restrictions are product safeguards, not access control.
- Imported repositories run their own build and test code after you confirm trust.
- Workspaces are ordinary folders in your data directory; other local software can read
  them.

## Data and privacy

- No telemetry, no accounts, no cloud database.
- Session data, test results, reports and AI usage metrics are stored in a local SQLite
  database (`~/.oa-practice/data/database.sqlite`). Tutor conversations are kept in memory
  only.
- AI OA Practice never stores Git or GitHub credentials; cloning uses your system Git
  credential helper. It never pushes.
- If future features need secrets they will use VS Code SecretStorage.

Details: [docs/EXECUTION_SECURITY.md](docs/EXECUTION_SECURITY.md) and
[docs/AI_DESIGN.md](docs/AI_DESIGN.md).
