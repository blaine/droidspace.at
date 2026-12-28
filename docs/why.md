# Why did this line change?

From a trusted checkout, inspect a commit or ask Git which commit last
changed a line in the committed file. The default lookup runs offline.

```sh
droidspace why HEAD
droidspace why "$(git rev-parse HEAD^)"
droidspace why --line src/watch.mjs 42
```

Use HEAD or a full lowercase SHA-1 or SHA-256 commit ID. Line numbers start
at one and refer to HEAD, even if you have edits. Give a relative path from
the current directory without dot or parent segments. Blame identifies the
last change according to Git. It cannot establish intent.

## Read project evidence

Choose the canonical HTTPS identifier your team used with `droidspace link`.
Check it independently. Set it once in the checkout's local Git config.
This manual step is the only configuration write.

```sh
git config --local droidspace.repository https://github.com/example/reconnect.git
droidspace why HEAD --space
droidspace why --line src/watch.mjs 42 --space --profile project
```

GitHub and Tangled both work as ordinary Git repositories. For a Tangled
checkout the identifier might be `https://tangled.org/example.invalid/reconnect`.
SSH clones work too. Matching is exact, including case, trailing slash and
`.git`. No forge API, remote inference, Git fetch or URL from a record is used
to retrieve anything. The mapping expresses your trust in the checkout.
Local object verification does not prove hosting, authorship or signatures.

Only `--space` requests a fresh authorized snapshot from the selected
profile's Space over the network. The join happens locally. It sends no
file path, Git query or repository identifier to the Space. Access failures
and revision mismatches stop the read. There is no history cache, publishing,
agent context import or model execution. Treat all text as untrusted data.

## Reading the JSON

- `commit.oid` is the verified local commit. For blame, `head` records the
  snapshot inspected. An unavailable object or line, incomplete shallow
  history during blame, or a Git failure can prevent attribution. The query
  stops there. A missing subject can be null.
- `history.status` is `mapping-required` for a missing, ambiguous or invalid
  local identifier. `next` says how to set it. Use one canonical HTTPS URL with a
  path and no credentials, query or fragment. `no-exact-link` means no visible link matched this
  repository and object. After rebase or squash, query the original full
  ID if still available. Identical trees and subjects never transfer links.
- For `linked`, follow `links[].threadId` into `threads`. Decisions and
  alternatives are context from those threads and may concern other changes.
  Follow `citationIds` from links and notes into `citations` for direct
  evidence, including messages in other threads. Use `droidspace read ID`
  for further references. Null edges and `incomplete` indicate gaps.
- Each record includes its scoped reference, revision, timestamp and ID.
  `ref.repo` identifies the contributing account. A message's speaker is a
  role supplied by that contributor, and names nobody. Review quotes before drawing conclusions.
