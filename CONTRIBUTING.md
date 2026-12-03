# Contributing to AI OA Practice

Thank you for helping. AI OA Practice is an educational project; contributions that make it a
better place to practise real engineering are especially welcome.

## Good first contributions

- **New challenges** - see [docs/CHALLENGE_AUTHORING.md](docs/CHALLENGE_AUTHORING.md). A
  challenge must pass `oa-practice challenges verify` before it is merged.
- Better symbol extraction or retrieval for a language (`packages/core/src/indexer`).
- Clearer error messages and doctor hints.
- Documentation and screenshots.

## Workflow

1. Fork and create a branch.
2. `npm install && npm run setup`.
3. Make your change with tests.
4. Run `npm run lint`, `npm test`, and - if you touched the extension -
   `npm run test:extension`. If you touched a challenge, the Docker images or the
   execution engine, run `npm run verify:challenges`.
5. Open a pull request describing what changed and how you verified it.

## Principles

- Local first: no cloud services, telemetry or required accounts.
- The tutor guides; it never writes solutions. Do not add write, patch, shell or submit
  capabilities to the AI path.
- Correctness is decided by deterministic tests, never by a language model.
- Native VS Code UI wherever possible.
- Document only what is implemented and verified.

## Code of conduct

Be kind and constructive. Assume good intent, explain your reasoning, and remember that
many contributors are students.

See also [docs/EXTENSION_DEVELOPMENT.md](docs/EXTENSION_DEVELOPMENT.md) and
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
