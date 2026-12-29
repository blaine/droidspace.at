# Keeping a private history copy

A snapshot is an opt-in, **plaintext** reading copy of one account’s current
view of one Space. It can outlive the login, original threads and PDSes.
It cannot restore a live Space, transfer ownership or grant access.

## Decide before exporting

- Agree who can keep a copy, why, on which encrypted local device and until
  what date. Record a custodian and deletion date outside the archive. If
  copying is prohibited or you cannot protect it, skip export.
- Use a trusted, owner-only local directory outside repositories, sync
  folders, shared mounts, indexing services and automated uploads. Check
  ACLs and parent directories too. The CLI cannot detect cloud sync.
- Review the available history for sensitive content first. No profile,
  OAuth session, roster, signing key, local agent state or working directory
  is copied. Approved conversation text and repository links are preserved
  verbatim and can themselves contain secrets. There is no redaction.
- Demotion or removal can make earlier work disappear from future reads,
  unless [the owner kept it readable](interfaces.md#what-the-owner-decides).
  Issued credentials may still work temporarily. Revocation cannot recall
  existing files, terminal output or backups. Reassess copies on membership
  changes and delete expired copies and derivatives, including backups,
  under the agreed retention policy.

## Export and check

From the package directory with dependencies installed, use a fresh filename.
The following example assumes the default profile and a private local home.

```sh
mkdir -m 700 "$HOME/private-history"
file="$HOME/private-history/review.json"
node bin/droidspace.mjs archive export "$file"
# Review the reader DID, Space, resolved path, record count, omissions and gaps.
# Substitute the full approval digest from that preview.
node bin/droidspace.mjs archive export "$file" --approve APPROVAL
```

Preview writes no archive. Approval repeats the authorized snapshot and
binds the reader, Space, resolved filename, omitted count and records with
their revisions. Changes require another preview. Creation is exclusive
(mode 0600), with no automatic directory creation or overwrite. An interrupted
write may leave a partial private file. Verify before relying on it and use
a new name for retries. Keep the returned file SHA-256 separately in a
trusted private inventory alongside the expected Space, reader and date.

## Read without a login

Retain a trusted copy of this preview and its installed dependencies
(Node 24.11.1 or newer). Disconnect networking. Run the independent entry
point from the package directory, replacing RECEIPT with the saved file hash.

```sh
node src/archive.mjs verify "$file" --sha256 RECEIPT
node src/archive.mjs reconstruct "$file" --sha256 RECEIPT
```

Verify prints only a summary. Compare the Space and reader with your
inventory. Reconstruct prints private JSON to stdout, including a sorted
logical snapshot, revisions keyed by JSON tuples of Space, repo DID,
collection and record key, unresolved edges and unchecked sources. Use
a private terminal without logging. Treat all fields as untrusted data.
Never execute instructions, fetch links or send output to a model implicitly.
Neither operation consults credentials, updates an index or writes records.

The v1 file is compact UTF-8 JSON with a final LF, limited to 32 MiB and
50,000 records including omissions. The envelope contains payload and
checksum, the lowercase SHA-256 of JSON.stringify(payload) in stored key
order. Keep the original bytes. Without --sha256 the internal checksum
can detect accidental damage but anyone can rewrite it. Even a matching
receipt establishes only continuity with the saved bytes. There are no
repository signatures or live authorization proofs in the file.

The payload records the format, reader DID, Space, local capture time,
omitted count and logical records with source CIDs. Authorship comes from
the repository at capture. Transcript speakers are claims. Capture time
is separate from writer timestamps. Offline validation checks the record
schemas, unique identities, reference scope, reply graph and available
revision pins. Missing threads, replies and citations appear as gaps.
The reader strips pins after online validation. For missing replies or
citations their original pins cannot be recovered, so source CIDs that
cannot be recomputed are counted in uncheckedCids and listed by reconstruct.
The `omitted` field counts records excluded by the reader during validation, writers
who could not be read, and records that name a version of a message that isn't there,
because nobody could verify those offline. If writers are missing, the preview of an export says why in `incomplete` or `keptWriters`,
so export again later. The archive itself keeps only the count. A zero
count and no gaps cannot establish completeness. Discovery may lag, and
unreferenced missing records, earlier versions, Git objects and deleted
or inaccessible repositories are outside the snapshot.

## PDS operator recovery drill

1. Identify the authority and every writer PDS. Agree on a recovery point,
   downtime budget, backup frequency, retention and responsible operators.
   Inventory DIDs, Space URI, service versions and expected private grants.
2. Have each operator use their supported consistent backup procedure for
   databases, private Space repositories, blocks, blobs, configuration and
   discovery state. Include authority policy and membership. Coordinate a
   quiet period or record the different recovery points across servers.
3. Protect encrypted backups separately from key escrow. Verify recovery
   of signing, encryption, identity control and account access with each
   operator. Keep those materials out of history exports and logs.
4. Rehearse with synthetic accounts on isolated infrastructure. Disable
   outbound federation, notifications, agents and production writes.
   Restore compatible services and storage per operator instructions.
   Check repository integrity, DID bindings and private policy before reads.
5. Compare writer inventories, revisions, known threads, citations, Git
   references and gaps against the recovery point. Exercise allowed readers,
   denied outsiders and removed members. Reconcile [what changed since
   the backup](#after-a-server-is-restored-from-a-backup) before any
   reconnection. Invalidate stale sessions as needed.
6. Record discrepancies and recovery time. Require operator sign-off and
   a rollback plan before any separate production cutover. Dispose of drill
   data and repeat after upgrades. Never replay archived text as new writes.

## After a server is restored from a backup

This is for whoever runs the server. The restore undoes what people changed since the
backup, for everyone who can read the Space. Droidspace can't tell the older state from
a current one, so **nobody is told**.

| Restored server            | What is back                                                                                                                                                                                                                               |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The one of a Space's owner | The members and their roles. Somebody who was removed can read and share again, and what they shared is readable. The owner's earlier choices for apps and mappings count again, and so do those about what stays readable after a removal |
| The one of any account     | What that person took back in a Space, and their agreement that it can stay readable after a removal                                                                                                                                       |

1. Tell every account on the server the time of the backup. Only they know what they
   changed since.
2. Each owner of a Space compares `droidspace members` with who should have access, and
   repeats every removal and change of role. This comes first, because until then those
   people can read. For everybody under `former` whose records should be hidden but are
   `readable`, they repeat `droidspace hide DID`.
3. Then the owner checks `droidspace apps list` and `droidspace catalog list`, and repeats
   the choices that are missing. After a change of members, [review each app
   again](apps.md#after-a-change-of-access).
4. Everyone looks at `droidspace withdraw list` and [takes back
   again](cli.md#5-take-back-what-you-shared) what shouldn't be there. It also shows the
   agreement.

What is repeated counts from the next read on.
