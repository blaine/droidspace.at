# Project records and compatibility

The design unit is a whole project. One authority manages membership in
`at:space/<authority DID>/at.droidspace.project/<key>`. Each writer stores
contributions in their own repository for that Space.

## Opening an earlier project

New Spaces use `at.droidspace.project` and its `thread`, `message` and
`gitLink` collections. The shared reference definitions live in
`at.droidspace.project.defs`. Earlier preview Spaces use `app.getbb.project`.
The full Space URI selects one family of collections for reading, writing
and OAuth. A different type with the same owner and key is a separate
project with its own membership and history.

Keep using existing profiles, saved dashboard entries and invitations.
When signing back in as an owner without a saved entry, use the full
original Space URI in Manage or as the CLI login target. A bare key selects
the new namespace. Older clients need an upgrade to work with new Spaces.

No records are copied. Replacing the prefix in a reference would break
record identity and revision pins. Moving an existing project would require
a separately approved migration of its history, citations and membership.

## Reading an authorized snapshot

1. Check membership and policy from the authority's repository. Read
   the available writers' repositories. Never derive the writer from text.
2. Index by Space, repository DID, collection and record key. A thread
   reference identifies the conversation across revisions. Each reply or
   citation additionally records the exact referenced revision's CID.
3. Verify those revisions before projecting edges to logical references.
   Missing records produce gaps. Mismatched revisions, conflicting replays,
   cross-Space edges and reply cycles fail the read. Recovery of historical
   revisions is outside this preview.
4. Render messages and Git links with their own writer identities. Timestamps
   provide display order with a deterministic identity tie-break. Reply edges
   establish causality across imperfect clocks. A speaker or recipient field
   can neither prove delegation nor change visibility.

The source Lexicons for the [Space](../src/space.json),
[references](../src/defs.json), [thread](../src/thread.json),
[message](../src/message.json) and [Git link](../src/gitLink.json) build
with the pinned Lex CLI. [wire.mjs](../src/wire.mjs) handles transport and
revision checks. [model.mjs](../src/model.mjs) enforces a narrower subset,
including canonical UTC timestamps with milliseconds, exact fields and
canonical HTTPS repository URLs. A Git object ID records a link to a commit.
No remote credentials, filenames, branch names or checkout paths are needed.

## Showing what a former writer shared

Readers hide what somebody shared once they lose write access, until they have it back and [write
anything here](interfaces.md#if-somebody-gets-write-access-back). They
show a record of theirs only if all of this holds:

- The owner keeps a list, and the record is on it with the CID that it has now.
- The person agreed. Their agreement is still in their repository, valid and on the list too.
- The person's own server still has the record.

The owner's version writes these when somebody [loses write
access](interfaces.md#what-the-owner-decides). This is what readers accept, in Spaces of the type
`at.droidspace.project`. The [three draft Lexicons](../lexicons/at/droidspace/project) are
unregistered, and they can't say everything that follows.

| Collection                         | In the repository of                | Key                                     |
| ---------------------------------- | ----------------------------------- | --------------------------------------- |
| `at.droidspace.project.former`     | the owner, one note for each person | SHA-256 of the person's DID, in hex     |
| `at.droidspace.project.formerList` | the owner, 1 to 16 parts of a list  | SHA-256 of the text in `hashes`, in hex |
| `at.droidspace.project.agreement`  | the person                          | `after-removal`, and `asked`            |

- **Fields.** A note has `$type`, `space`, `person`, `shown` and `at`. With `shown: true` it also
  has `salt`, `total` and `parts`, and with `shown: false` it has none of these. A part has `$type`,
  `space` and `hashes`. An agreement has `$type`, `space`, `terms` and `createdAt`. An unknown or
  missing field makes a record invalid, because a later version could limit something by it.
- **Hash.** The first 16 bytes of the SHA-256 of the salt, the collection with the key, and the
  CID, as UTF-8 with a line feed between them: `salt\ncollection/key\ncid`. `salt` is
  16 random bytes as 32 lowercase hex characters, new for each list.
- **Part.** 1 to 30,000 hashes, joined and written as base64url without padding. Only the
  canonical text for these bytes is valid.
- **Whole list.** `parts` has the key of each part once, and `total` is the number of hashes in
  all of them. If a part is missing or invalid, or the number differs, readers show nothing by this
  person, and never only the parts that are there.
- **Times.** `at` and `createdAt` have a year of four digits and are exactly what
  `toISOString()` gives. They never decide what is shown.
- **Asked.** Beside the agreement, its writer keeps a record under `asked` with only `$type`, `space`
  and `createdAt`. It says that this account has agreed once, and stays when the agreement is taken
  back. Then [the account has to agree again](interfaces.md#agree-that-it-can-stay-readable) before it
  shares more. Readers ignore it. A writer never overwrites a record under `after-removal`, also one
  that it can't read.
- **Terms.** `terms` is a whole number from 1. A higher one may only allow more. Terms that
  allow less need another key.
- **Place.** Notes and parts count only in the owner's repository, and all three only for the
  Space that they name. A note about the owner has no effect.

To check another reader or writer, use this example with the salt
`000102030405060708090a0b0c0d0e0f`:

| Record                                          | CID                                                           | Hash                               |
| ----------------------------------------------- | ------------------------------------------------------------- | ---------------------------------- |
| `at.droidspace.project.agreement/after-removal` | `bafyreigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi` | `7acccbb0eec52a19339a242c997c5e87` |
| `at.droidspace.project.message/one:q`           | `bafyreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku` | `2fc0e0d6eed61e0c61472581ec80930f` |

Sorted by their bytes, both make one part. The order says nothing, and readers don't check it.

- `hashes`: `L8Dg1u7WHgxhRyWB7ICTD3rMy7DuxSoZM5okLJl8Xoc`
- Key of the part: `169a4a9dab0184274e0255c9db30b753666a490488efa6dc8993e409151702a1`
- Key of the note about `did:web:bob.example`:
  `4c5a8671ecdae2267928c76c08e90c65e52c1d0de77b0aba98ddc1bbee784de6`

## Changing the format

Test both directions with a writer, a reader and a second writer replying.
Read after a restart, after a member disappears and after a cited message
changes. Verify which records a real client can discover and which author,
audience, thread, revision and decision it actually displays.

Treat fields dropped by a conversion as a checklist of possible semantic
losses. A round trip that restores those fields from a private sidecar can
still leave the other client unable to display the author or enforce access.
Reject unsafe writes. Surface lossy reads explicitly. Never reinterpret
history as a request for generation. The current validator rejects unknown
fields in known record types and ignores unrelated collections. There is
no automatic downgrade, Gel bridge, Agent Chat bridge or Panproto runtime.

For repository hosts, preserve the same HTTPS identity and full Git OID
across clients. A URL can be renamed or reassigned. Treat repository moves
and rewritten commits as explicit changes. Future provider-specific links
can supplement these fields without requiring a particular forge.
