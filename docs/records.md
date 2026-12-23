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
