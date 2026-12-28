# Contributing

Start with [the demo](README.md#try-it-without-an-account). Pick one user
journey to improve and describe how someone else can verify the change.
Good first contributions include reproducing the demo on another platform,
improving an error message and adding examples of missing or stale evidence.

## Verify a checkout

Use Node 24.12.0, npm 11 and Git with SHA-256 repository support. Tests
start disposable PDSes on local ports. Run on a trusted development machine.
A test that starts one imports `test/loopback.mjs` first, which keeps it on this
machine and removes its files at the end, also after an interrupt.
The core needs no bb server. The optional plugin tests need the bb CLI
on PATH. The workflow installs bb-app 0.51.0 in a temporary prefix.

```sh
npm ci
npm run check
(cd mcp && npm ci --ignore-scripts && npm test)
cd plugin
npm ci
DROIDSPACE_TEST_REAL_BUILD=1 npm test
```

The core check includes Lexicon generation, OAuth loopback consent,
multi-writer access, receipt replay, synthetic Git repositories and the demo.
The plugin check builds TypeScript and bb bundles, renders the UI in jsdom
and tests installation and rollback with simulated registration. The CLI
may report a build SDK different from the 0.6.245 declarations. Test host
compatibility on the target release before distribution.

## Architecture

- `bin/` handles commands and redacts network errors. `src/profile.mjs`
  binds a local OAuth session to a role, account and project.
- `src/transport.mjs` authorizes access. The [record model](docs/records.md)
  reconstructs history. `src/client.mjs` publishes paired exchanges.
- `src/collaboration.mjs` implements Git lookups, search, reviewed messages
  and local receipts. CLI actions return JSON. Never evaluate shared text.
- `web/` is the [project console](web/README.md) for membership, invitations,
  history and bb sign-in. `mcp/` serves [read-only history tools](mcp/README.md).
- `plugin/` is an optional bb adapter. Preserve the default local-only state,
  native grouping and the user's ability to stop pending sharing.

Use synthetic data in tests, screenshots and issue reports. Include
regressions for access loss and malformed data. Keep generated bundles,
local profiles, real project references and private transcripts out of Git.
Review [security boundaries](SECURITY.md) and the Apache 2.0 license before
contributing. Include provenance and applicable notices for third-party code.
