# Refreshing a private project

Each refresh starts with the bound account and canonical Space URI. The client
authorizes and consumes the authority's entire SDK-verified repository before
using its policy or roster. It lists writers from the beginning, applies the
last entry for each DID (including removals), and checks active writers against
the roster. The authority must be present. Other repositories are read in
batches of four. Only the verified repository determines the author.

The same authority download supplies project records and membership. After
reconstruction, a fresh client renews authorization and checks that the
authority's policy and roster still match that download. If its commit moved, it
reads the changes and compares those records. Publication checks
again after an approval callback. The PDS enforces access at write time.
Independent PDS reads and the final write cannot form one atomic transaction.
A writer can still edit a record after its repository was read.

## Conflicts and retries

A change to the roster, policy or listed writers during a read is a conflict.
The owner's other writes are not. Reads, and
publications that have not been sent, start again up to eight times, with no new
attempt after 60 seconds. Every attempt gets a new credential, roster and consent
check. Once the write request is sent it is never repeated, because a lost
response does not prove a failed write. Check history before sharing again.

## Limits and failure handling

- A scan has a 60-second abort signal. A separate membership read or
  post-approval check has its own 60 seconds. Cancellation is cooperative.
  Synchronous validation and SDK response buffering can exceed these budgets.
- At most 2,000 writer entries and 32 cursor advances are accepted. Unknown
  entries and repeated or empty continuation tokens stop the scan.
- All repositories together may supply up to 50,000 records and 64 MiB of
  UTF-8 JSON record values, including reserved and unrelated collections.
  Production guarded fetch retains its 32 MiB response limit. These are input
  limits. Memory use includes decoded archives and indexes.
- **Reads contain bad data.** A record that is malformed, out of scope or cites a
  different revision is left out. So is a writer whose repository cannot be read
  or verified, does not answer within 20 seconds, or is the largest one when
  the limits are exceeded. A false claim about another record removes only the
  claim. `omitted` counts records and writers left out. `unavailable` counts just
  the writers. Consumers should show the count alongside gaps. If someone edits
  a cited message, records citing the old version are left out.
- **The authority stays strict.** A failure in its repository, policy or roster
  fails the read.
- **Publication checks what it needs.** It uses the same view as reading, with
  the new records in it. They and everything they refer to must be there. The
  publisher's own repository must load completely, like the authority's.

## What is left out

`droidspace brief`, the MCP `brief` tool and the console's history list up to 20
records and writers that are left out, each with [a fixed
reason](interfaces.md#9-one-bad-record-stops-nobody-else). The list never repeats
what a record says.

An owner has nothing to do about a bad record. It is left out, everyone can still
publish, and the rest of that writer's history stays. Only its writer can correct
or delete it.

A writer who floods the Space is different. When the limits are exceeded, the
largest writer is left out whole, and that can be someone with a long honest
history. The answer to flooding is to remove the writer who floods. That hides
everything they wrote.

## Incremental reads

The bb plugin passes a `snapshotCache()` from `src/cache.mjs` when it opens a
project. The next read asks each host only for changes since the last verified
head. The SDK checks the result against the host's current commit. A mismatch, a
gap or a long log falls back to the full archive.

It is consulted only after the authority has approved a fresh credential, so a
removed member is refused on the next read. The memory copy lasts ten minutes
and is cleared when a connection changes and at shutdown. The CLI and web console
keep nothing.

## Quick updates

The bb plugin can learn from a console that a Space changed, instead of finding out
at its next check. `src/updates.mjs` waits for changes and `web/relay.mjs` answers.

1. bb gets a token for the Space from the console it was paired with.
2. bb gives the console's address and the token to the Space's server when it asks
   for its normal credential. The server confirms the token with the console.
3. The server reports each change to the console, which raises a number.
4. bb keeps one request open for each console, with the last number it saw for up to
   16 Spaces. A different number starts one normal, fully checked read. Changes
   within two seconds of a check are combined into one more.

The registration lasts an hour and is renewed by any read. bb reads at least every
30 minutes for this.

- **Access never depends on it.** If the console doesn't confirm within five
  seconds, or the request fails for any reason except a denial of access, bb asks
  for the credential again without a registration and leaves it out for 10 minutes.
  This deletes nothing.
- **Reports can be lost.** The minute check becomes a five-minute check only after
  a report has really arrived. It returns to every minute when the console cannot
  be reached, a check fails or cannot read every writer, the registration is 50
  minutes old, or a check finds something that was not reported.
- After a failure bb waits 5 seconds, then longer, up to a minute. If something
  ends the open request early, bb asks for a shorter one, down to 5 seconds.
- The CLI and web console don't use this.

See [the console's routes and limits](../web/README.md#quick-updates).

## Encrypted history on disk

`src/vault.mjs` also keeps those verified repositories on disk, so the first
refresh after a bb restart downloads only changes. There is nothing to configure.

- **Files** are in the plugin's own bb directory, sealed with AES-256-GCM.
  **Keys**, one for each account and Space, are in
  `~/.droidspace/history-keys`. Both are readable only by the OS user.
- Record content is hashed again when loaded, and the SDK checks the result
  against the host's current commit. A damaged file is deleted and downloaded again.
- The key and files are deleted when the authority denies access or the Space is
  disconnected. A writer who loses write access has their file deleted on the
  next read. A network failure deletes nothing. Copies unused for 30 days are
  deleted when bb starts or its connections change.
- A changed repository is written at most every five minutes.
- Without a plugin directory, or if storage fails, history stays in memory only.

What this does not protect against:

- A program running as the same OS user can read both the keys and the files.
- A removed member's computer keeps its copy until it next contacts the authority.
- bb snapshots the directory before some plugin updates. Such a copy can outlive
  a deletion, but is unreadable once its key is deleted. A backup of the whole
  home directory contains both.
- Uninstalling the plugin deletes the files and leaves the unused keys.

`node scripts/bench-sync.mjs` measures refresh and publishing on a local network
in about 30 seconds.

Run `node --test test/resilience.test.mjs test/records.test.mjs test/sync.test.mjs test/transport.test.mjs test/updates.test.mjs test/vault.test.mjs`
after installing the locked dependencies. These tests use synthetic data and
local test PDSes.
