# Dependency and SDK review

Reviewed 2026-12-23 with Node 24.12.0 on Linux, and the audits again on 2026-12-30
for 0.10.0-preview.20. It names two more development packages for the tests of
`examples/word-search`, `@atproto/identity` and `@atproto/space`, which were already installed
as parts of others. Production audits report one
advisory, in Zod 3. It is reachable, no compatible fix exists upstream, and
Droidspace limits the documents that reach it. Repeat the audits on the final
release tree. Registry results change.

## Registry audit

Run `npm audit` and `npm audit --omit=dev` in each package. The counts are
affected packages, including dependents.

| Lock and scope | Moderate | High | Critical | Distinct advisories |
| --- | ---: | ---: | ---: | ---: |
| Core, full, before | 6 | 52 | 1 | 61 |
| Core, full, 2026-12-30 | 0 | 39 | 0 | 1 |
| Core, production, 2026-12-30 | 0 | 17 | 0 | 1 |
| `plugin/` and `mcp/`, full and production, 2026-12-30 | 0 | 0 | 0 | 0 |

## Zod 3 in the AT Protocol packages

[GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) covers
versions below 4.6.6. Zod keeps every error of an invalid array.

**Upgrading does not help.** `@atproto/oauth-client-node` 0.7.0 and the releases
published with it (`oauth-client` 0.12.0, `did-resolver` 0.5.0, `handle-resolver`
0.5.0, `lex-space` 0.2.0) still require `zod ^3.23.8`. They limit metadata to
256 KiB, which is not enough, as the table shows. They also contain breaking
changes: `safeFetch` becomes mandatory, and the default one of `NodeOAuthClient`
no longer limits size or time. The locks stay on the current versions.

**Forcing Zod 4 does not help enough.** With an npm override to 4.6.7, the worst
256 KiB document still cost about 500 MB. Upstream does not support that major.

**Remote input reaches it.** Whoever controls a handle or DID controls the
document that is validated. The console resolves the handle sent to
`/pair/start` before any sign-in. OAuth metadata and token responses come from
the server that this document names. These are local measurements of the
installed resolver with a synthetic DID document, in a process limited to a
1.5 GB heap:

| Invalid `authentication` array | Time blocked | Peak memory |
| --- | ---: | ---: |
| 64 KiB | 2.3 s | 640 MB |
| 256 KiB | 8.7 s | 1.9 GB |
| 2 MiB, the console's previous limit | about 15 s | out of memory |
| 2 MiB, with the new limit | 0.04 s | 107 MB |

**The limit.** `src/bounded.mjs` refuses a response above 256 KiB or 1,024
commas while reading it, before JSON or Zod parses it. The most expensive shape
found within the limit costs about 60 MB and 0.2 s. For comparison, the metadata
of bsky.social has 67 commas, a typical DID document 16, and the PLC directory
limits an operation to 7,500 bytes. Requests with an `Authorization` header read
project data and keep the caller's own limit. The client sets that header, so a
server cannot use it to avoid the check.

Pass new fetches of identity or OAuth documents through `bounded`.

## Development tools

The remaining full-audit findings are the same Zod advisory below
`@atproto/dev-env`. `overrides` in `package.json` replace the other vulnerable
packages of the test network: fast-xml-parser (the critical finding),
Nodemailer, sharp, Undici 5, Kysely 0.23, domutils and minimatch. They change
only development entries of the core lock. Several cross a major version that
upstream has not adopted, so remove each override once `@atproto/dev-env` or
`@atproto/lex` includes a patched version. Keep test services disposable, with
synthetic inputs.

The plugin still installs Zod 4 as `droidspace-zod` beside Zod 3. Keep the alias
until no production package requires Zod 3.

## Verification on 2026-12-20

These checks predate the changes above.

Use temporary copies, an isolated home and a physical temporary path.
With cached dependencies, run `npm ci --offline --ignore-scripts` in
each package. Rebuild the core SQLite binding with local headers.

```sh
npm rebuild better-sqlite3 --offline --build-from-source --nodedir="$(dirname "$(dirname "$(command -v node)")")"
npm run check
(cd plugin && npm test)
node scripts/verify-plugin.mjs "$TMPDIR/verified"
(cd plugin && DROIDSPACE_TEST_REAL_BUILD=1 npm test)
```

- Core passed 71/71 and completed the reconnect demo on rerun with a
  canonical temporary path. The first run passed all tests but the demo
  failed Git commit verification. The cause was not isolated.
- With bb 0.51.0 and a cached build toolchain, the ordinary plugin suite
  passed 50/50 and the production-only build verifier passed its one
  smoke test. Both app and server metadata reported SDK 0.6.246.
  TypeScript and the smoke test use the pinned 0.6.245 declarations and
  package. Both versions satisfy the declared SDK minimum of 0.6.216.
- The real-build installer test uses its own fresh home and cache.
  With this standalone bb 0.51.0 executable, 49/50 passed. The installer
  could not resolve `npm/package.json`. A temporary bb launcher exporting
  `NODE_PATH` from `npm root -g` before invoking the same executable
  yielded 50/50. Check npm resolution in the intended CI installation.
- Verify the bb executable inside the actual build environment. An
  isolated PATH selected bb 0.49.0 with SDK 0.6.144. Its real-build
  suite and verifier passed despite both versions falling below the
  declared minima. Check both `dist/*.meta.json` files after building.

Registration was simulated. The verifier checks SDK metadata presence
and supplies the pinned SDK for its smoke test. Before distribution,
confirm the target host loads both bundles and exercise the UI and server
together on that host. See the [release rehearsal](release.md) for the
separate inventory and packaging checks.
