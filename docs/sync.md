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
again after an approval callback.

The console and a few commands look at the members first, before they read anything else.
The read right after that gets its own credential and decides on access again. It asks for
the authority's latest commit, which the SDK verifies like an archive. If that is still the
one that was just checked, the archive isn't loaded again. After any change it is, so a
changed member list, policy or choice of an app counts as before. A copy that was kept on
disk never gets this shortcut, because its contents have to be checked first.

The PDS enforces access at write time.
Independent PDS reads and the final write cannot form one atomic transaction.
A writer can still edit a record after its repository was read.

## Conflicts and retries

A change to the roster, policy or listed writers during a read is a conflict.
The owner's other writes are not. Reads, and
publications that have not been sent, start again up to eight times, with no new
attempt after 60 seconds. Every attempt gets a new credential, roster and consent
check.

A lost response does not prove a failed write. So if a request to create records gets no
answer, or the server fails, Droidspace looks for the record under its key:

- If it is there with the same content, the write was made.
- If it is not there, the server's log of the account's own writes and deletions decides. If
  the log shows that the record never arrived, the request is sent once more. The key can hold
  only one record, so a late first request can't create a second one.
- If the log shows that somebody withdrew the record in the meantime, nothing is sent again.
- If the look fails, or the log no longer goes back to the read before the write, the error
  stays. Check history before sharing again.

A server's refusal is an answer, so nothing is sent again. Installing, removing and
withdrawing never send anything twice. If a connection ends before a read is
answered, that read is sent once more.

## Limits and failure handling

- A scan has a 60-second abort signal. A separate membership read or
  post-approval check has its own 60 seconds. Cancellation is cooperative.
  Synchronous validation and SDK response buffering can exceed these budgets.
- At most 2,000 writer entries and 32 cursor advances are accepted. Unknown
  entries and repeated or empty continuation tokens stop the scan.
- All repositories together may supply up to 50,000 records and 64 MiB of
  UTF-8 JSON record values, including reserved and unrelated collections.
  Production guarded fetch retains its 32 MiB response limit. A repository arrives in one
  response, so another account's can't be larger than that. These are input
  limits. Memory use includes decoded archives and indexes.
- A writer who is left out for their size is `too-large`, whichever of these limits it was. Only
  they can still [list what they shared](interfaces.md#if-your-records-are-too-large), page by
  page from their own server, up to four times the limits above, 2,000 requests and five
  minutes.
- If the largest writer was left out, and then another one fails or is left out too, there can
  be room again. The first one is then read once more, so nobody is called `too-large` who fits.
- **Reads contain bad data.** A record that is malformed or out of scope is left out. So is a writer whose repository cannot be read
  or verified, does not answer within 20 seconds, or is the largest one when
  the limits are exceeded. A false claim about another record removes only the
  claim. `omitted` counts records and writers left out. `unavailable` counts just
  the writers, and `incomplete` says why they are missing. Consumers should show it and the
  count alongside gaps. `former` counts the accounts that shared here and lost write
  access. None of the other counts has them. If a
  cited message is there in another version, records that cite the old one stay,
  [without the link](memory.md#if-a-source-changed).
- **A former writer takes nobody's place.** The owner can keep a list of what such an account
  shared. If the account agreed, readers show the records on it for as long as nobody changes
  them, and `former` leaves the account out. [When there is a list](interfaces.md#what-the-owner-decides).
  These repositories are loaded last, for at most 10 seconds each and 15 seconds together, and
  get only the room that everybody else leaves. Without a list, nobody asks their server.
- **A former writer's silent server costs three seconds at most.** While the active writers
  load, each of these servers gets a small question, eight at once. Whoever hasn't answered
  three seconds after the start, or a quarter of a second after the active writers are done if
  that is later, is `unavailable` in this read, and nobody loads their records. All of them
  together cost no more than that, and nothing is remembered for the next read. A server that
  answers and then sends its records too slowly still costs the 10 or 15 seconds.
- **The authority stays strict.** A failure in its repository, policy or roster
  fails the read. If it is too large, only its owner can change that, so new shares by the owner
  [end at three quarters of these limits](interfaces.md#if-the-owners-records-are-too-large).
- **So does a limit on the reader's own repository.** If a server refuses it because of too
  many requests, the read fails. An app could otherwise take its own records for withdrawn.
  After any other failure the reader's own records are left out and named. The console only
  displays, so it shows everyone else's and says that the reader's own are missing.
- **The reader's own account must be on the writer list.** The Space's server adds an account
  when it hears of a write by it. If write access ends and comes back, the account returns to
  the list only with its next write. If an account that may write isn't listed, the read asks
  its own server for one record. If there is any, the account is named as `unlisted`. A
  shared exchange gets it listed again, so the reads for one take the account as listed. It
  can then continue a conversation that is missing for everyone.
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

The bb plugin and the MCP server pass a `snapshotCache()` from `src/cache.mjs` when they
open a project. The next read asks each host only for changes since the last verified
head. The SDK checks the result against the host's current commit. A mismatch, a
gap or a long log falls back to the full archive.

It is consulted only after the authority has approved a fresh credential, so a
removed member is refused on the next read. The memory copy lasts ten minutes
after the last read. It is cleared when a connection changes and at shutdown, and in the MCP
server also when the sign-in is gone or belongs to another account. The CLI and web console
keep nothing.

### The form that searches use

To search, `src/memory.mjs` makes something else of a verified read: every passage with its
citation, the links between records, what an owner's choice holds back, and an index of the
words. For a large Space that is most of the work. So the cache also keeps this form, in memory only,
and the next search, or any other command that opens or lists records, uses it if nothing
changed.

- **Every answer still needs its own read.** That asks the authority for a fresh credential,
  checks the members, and compares the commit of every writer. Only then does the cache look
  for a form. If access is denied, the form is gone with everything else of that Space.
- **It only counts for the very same state.** That is the commits of everyone who is shown, the
  members, everything the read says about who is missing or can't share any more, and the
  local mappings. An edit, a withdrawal, a removal or a new choice by the owner changes at least one
  of these, so the next answer is made anew.
- **What depends on the time is never kept**, such as whether an app still shares by itself.
- **Nobody can change it.** All answers share one form, so its records are frozen.
- **It ends five minutes after the last command that used it.** bb's own checks every minute don't
  count as use. All forms together may have 64 MiB of text, and whichever was unused the longest
  goes first. In the largest Space that a read allows, a form takes about 125 MB of memory.

Nothing of it is written to disk. `node scripts/measure-again.mjs` measures repeated searches
with invented data.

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
  next read, unless the owner kept what they shared. A network failure deletes nothing. Copies unused for 30 days are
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

## Index and text of each Space, in files of their own

`src/space-files.mjs` is the first part of an index that stays on disk. **Nothing
uses it yet**, so no search reads it and nobody's computer has these files.

- Each Space has its own folder and its own random key, kept apart from the files.
  The Space's full address is part of every seal, so a file in the wrong place
  doesn't open. Names of files and folders say nothing about the Space.
- Files open only with a fresh check of access. It counts for 60 seconds from when
  the check was sent, and ends at once when the Space is deleted here.
- The index has only fields from a fixed list. Text is a file for each writer, and
  has only records that the index marks as allowed. When a writer's records or the
  owner's choice change, that writer's old text doesn't open any more.
- A save that began before somebody else's save is refused, so it can't bring back
  what a person took back meanwhile.
- Files without a check for 24 hours count as missing and are deleted.

Its limits:

- One process for each folder. A second one could undo what the first has saved.
- Deleting a key says nothing about what the disk itself still has. A backup of
  both folders contains keys and files.
- A program running as the same OS user can read both.
- On a server, one person's refusal must never delete a Space's files. Only the
  Space's own server can say that it is deleted.

`node --test test/space-files.test.mjs` mixes five invented Spaces with the same
names, and also checks that it notices a version that shares its files.

`node scripts/bench-sync.mjs` measures refresh and publishing on a local network
in about 30 seconds.

Run `node --test test/resilience.test.mjs test/records.test.mjs test/sync.test.mjs test/transport.test.mjs test/updates.test.mjs test/vault.test.mjs`
after installing the locked dependencies. These tests use synthetic data and
local test PDSes.
