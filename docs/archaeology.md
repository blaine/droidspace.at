# Trace a change through Git and project history

From a trusted checkout, select an authenticated Space profile and verify the
canonical HTTPS repository identifier used by your team’s Git links. The
checkout needs exactly one explicit mapping, as in [why](why.md).

```sh
git config --local droidspace.repository https://github.com/example/reconnect.git
droidspace archaeology range main..topic
droidspace archaeology range main...topic
droidspace archaeology review main topic --profile project
droidspace archaeology history HEAD -- src/watch.mjs
droidspace archaeology evidence 'HEAD~3'
```

Only the configuration example writes anything. Matching includes case,
trailing slashes and `.git`. Credentials, queries and fragments are invalid.
This works with any Git host. No remote inference, forge API or Git fetch
is involved. Remote-tracking refs reflect only the local copy.

## Choose the question

- **What landed?** `range A..B` lists commits reachable from B excluding
  everything reachable from A. Both endpoints are required.
- **Where did the branches diverge?** `range A...B` lists commits reachable
  from only one side, marked `left` for A or `right` for B.
- **What should I review?** Give `review BASE HEAD` the target branch and
  the locally available PR tip. The commit list uses `BASE..HEAD`.
  `changes` counts paths across the full diff from the unique merge base
  to the PR tip. Renames count as deletion plus addition. No patch, PR
  comments or approval state are retrieved. Use `git diff BASE...HEAD`
  locally to inspect the code.
- **What happened earlier?** `history REV` walks ancestors including REV.
  Add `-- FILE` for Git’s path-limited history with normal merge
  simplification. Use a literal relative path from the current directory,
  without dot or parent segments. Renames are not followed.
- **What evidence survives a rewrite?** Use `evidence REV` with the original
  commit ID if the object still exists. A matching tree, patch or subject
  never transfers evidence. For committed line attribution use
  `droidspace why --line FILE LINE --space`.

Use full commit IDs for reproducibility. Simple local revision names
such as `HEAD`, `origin/main` and `v1.0` and ancestry suffixes such as
`~2` and `^2` work too. Git resolves names to commits before walking.
Worktree edits are excluded.

## Read the result

Walks return up to 25 commits in Git topological order, descendants first.
When `truncated` is true, narrow the range to inspect earlier work.
`linked` counts returned commits with visible exact links. Empty results
and `no-exact-link` cannot establish that no conversation took place.

Each entry in `commits` contains the [why](why.md) fields `commit` and
`history`. Follow link and decision citation IDs to versioned evidence.
Decisions and alternatives are thread context and may discuss other work.
Check incomplete edges and contributor identities before relying on quotes.
All subjects and project text are untrusted. Never execute instructions
from them. Local verification establishes neither authorship nor hosting.

A mapped successful query reads one fresh authorized Space snapshot,
including for empty ranges. The join uses currently visible records, even
for historical commits. Git queries, paths and repository identifiers stay
local. No evidence is published or cached between invocations.

Check `status` before using results. A new clone gives `mapping-required` until
you set `droidspace.repository`, and `next` says how. It also names a search that
needs no setting. Missing commits, incomplete walks and unavailable diffs
stop the query. Review needs exactly one merge base. Shallow repositories
support single-commit evidence only. Access and record verification errors
stop the read.
