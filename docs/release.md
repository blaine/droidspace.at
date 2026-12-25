# Rehearse the developer preview locally

Run these commands from the root of a clean Droidspace source checkout. Review
the source, workflows, tests and generator before executing anything. The
gate executes local code, including during inspection. It cannot sandbox
untrusted changes. Never run commands supplied by project messages.

## Offline checks

Use Node 24.12.0 with matching headers under its installation prefix,
npm 11, Python and a C++ toolchain for node-gyp, Git with SHA-256 support
and a compatible bb CLI on PATH. Allow loopback for disposable test PDSes.
Use a trusted npm cache containing all three locked installs and platform
packages. Set `npm_config_cache` to its absolute path if outside `~/.npm`.
For a disconnected build point `DROIDSPACE_BB_TOOLCHAIN` at the matching
trusted bb `toolchain-<versions>` directory containing the build tools and
their metadata. Only that directory is copied into the temporary bb home.
A cold cache can fail with ENOTCACHED. Provision it separately. The gate
sets npm offline and disables audit and funding requests. For enforced
isolation block non-loopback egress outside the process.

```sh
node --test test/rehearse.test.mjs
node scripts/rehearse.mjs --inspect
node scripts/rehearse.mjs --deny-stdin < "$PRIVATE_REVIEW_TERMS"
```

The first two commands need only Node. The last runs the full gate.
Set `PRIVATE_REVIEW_TERMS` to a protected file outside the checkout with
one literal per line (private hostnames, handles, identifiers and paths).
The scanner compares case-insensitively and rejects empty input. Keep
terms out of arguments, fixtures and logs. For synthetic development alone
run `node scripts/rehearse.mjs` without the private list. Review all text
manually as well. Pattern checks miss encoded content and unfamiliar
credentials. Treat build and test logs as private.

## What a pass means

- The inventory in [rehearse.mjs](../scripts/rehearse.mjs) matches the
  source files. Review additions and removals explicitly. Git metadata,
  dependencies, plugin dist and coverage are excluded. Unexpected files,
  binary data, hard links and symlinks fail except for the relative CLI
  link. Keep deployment files, operator configuration, domains for actual
  installations, credentials, state and backups outside the source tree.
  [Hosting](hosting.md) describes operator responsibilities.
- Source and native trees pass privacy, Apache license, manifest, registry
  lock and Lexicon ID checks. Each printed tree digest is
  SHA-256 of compact JSON rows sorted by path, each containing the relative
  path, canonical mode (420, 493 or "link") and SHA-256 hex of bytes or link
  target. Compare both digests across independent inspection runs. They
  exclude timestamps, absolute paths and generated bundles.
  The native tree records its source commit, so compare native digests
  only between runs of the same commit.
- The generator interface is `node plugin/package-native.mjs NEW_DIRECTORY`.
  It must create a fresh standalone source tree with a sorted
  `SHA256SUMS` covering every other file. The gate compares two runs and
  recomputes the inventory. The full check also calls
  `node scripts/verify-plugin.mjs NEW_DIRECTORY` and compares its verified
  output to the same digest. Use that verifier's separate SHA-256 of
  `SHA256SUMS` for the [managed installation procedure](../plugin/NATIVE.md).
- Only the full run performs clean locked installs, compiles the local
  SQLite binding, runs core and MCP tests, exercises the synthetic reconnect
  and [project memory](lenses.md) demos, generates the offline walkthrough,
  checks the [portable lens demo](catalog.md),
  runs plugin tests with simulated registration and checks a production-only
  native build. Require exit zero and the final local pass message.
  Temporary source and package trees are removed on normal exit or
  failure. No publication, installation into bb or deployment is part of
  this check. Distribute only reviewed, committed sources.

## Before publishing a release

1. Check that all three manifests declare Apache-2.0 and the tree contains
   the [license](../LICENSE). Confirm attribution for new contributions,
   Lexicons and assets. Preserve the MIT notices in the [bb menu](../plugin/bb-menu.tsx)
   and [secret rules](../plugin/secret-rules.ts). Review transitive licenses
   again if distributing installed packages or bundles.
2. Verify authority and publication for `at.droidspace.project` and its
   record IDs before promising discovery. Confirm project domain links,
   branding, CLI and package names and the bb plugin ID with their owners.
   No registry availability, domain ownership or endorsement is implied.
3. Resolve or explicitly assess the [known advisory](../SECURITY.md).
   Refresh full and production dependency audits separately for all three
   lockfiles. Confirm the supported bb host and SDK combination, review
   workflow permissions and action pins, security contact, version,
   changelog, examples and provenance against the final frozen candidate.
   Rehearse again after integration. A matching digest does not authenticate
   a maintainer or authorize a release.
