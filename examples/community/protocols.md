# Tangled issues and Colibri group chat

These are offline publisher examples. Each module exports a synthetic JSON
object named `sample` and a synchronous `convert(input)` that produces one
record or throws `TypeError` for unsupported input. The reader only needs the
matching [version 1 lens](../../docs/lenses.md). Run from the checkout root
with Node 24 and the root dependencies installed.

```sh
node --test test/community-protocols.test.mjs
node --input-type=module <<'JS'
import * as tangled from './examples/community/tangled.mjs'
import * as chat from './examples/community/chat.mjs'
console.log(JSON.stringify(tangled.convert(tangled.sample)))
console.log(JSON.stringify(chat.convert(chat.sample)))
JS
```

The wrappers, identities, text and CIDs are invented. The modules make no
requests and perform no writes. These examples check the subset they use.
They cannot verify origin, CID contents, authorship, access or completeness.
Native references remain publisher claims. Neither lens creates Space
relations or treats a source DID as the writer of the destination record.

## Tangled

[tangled.mjs](tangled.mjs) combines two response shapes in
`{ issue, comments }` for [example.tangled.issue](tangled.json).

- `issue` follows [getTicketView](https://tangled.org/tangled.org/core/raw/master/lexicons/org/tangled/track/getTicketView.json)
  and [ticketViewDetailed](https://tangled.org/tangled.org/core/raw/master/lexicons/org/tangled/track/defs.json).
  Tangled's [record reference](https://tangled.org/docs/reference/records/)
  distinguishes an issue from a pull request by the absence of `targetBranch`.
  The example uses `org.tangled.track.ticket` and excludes older `sh.tangled` formats.
- `comments` follows [listComments](https://tangled.org/tangled.org/core/raw/master/lexicons/org/tangled/feed/listComments.json)
  with [commentView](https://tangled.org/tangled.org/core/raw/master/lexicons/org/tangled/feed/defs.json)
  items in supplied order. Use one page without a continuation cursor.
  If supplied, `total` must match the item count. Each subject URI must match
  the issue. A matching count cannot reveal filtered or deleted comments.

The [repository DID and record key](https://tangled.org/docs/reference/identifiers/)
identify each record. The ticket URI becomes `sourceId` and anchors the optional
description. Each comment has its own URI anchor in the same repository.
The opener's DID identifies the issue actor and description author, even if
someone else later edited the text. Each comment requires its captured
version's `editor` DID. The original commenter may be unknown.

The lens uses the ticket CID as `revision`. Comments can change independently
and refer to an older ticket CID. Both the comment CID and subject CID stay
in the record alongside issue state. The lens selects the inline title and
[Markdown](https://tangled.org/tangled.org/core/raw/master/lexicons/org/tangled/markup/markdown.json)
text. It omits rendering, resolved mentions, blobs, reply structure, labels,
assignees and history. An issue without a body needs at least one comment.

## Group chat

[Colibri](https://colibri.social/about) is an AT Protocol group chat app.
The name “Calibri” remains unverified. [chat.mjs](chat.mjs) uses Colibri's published beta message
schema for [example.chat.channel](chat.json). The surrounding excerpt is
illustrative. It makes no claim of compatibility with an export tool.

- The publisher supplies `{ channel, title, messages }` for one
  [text channel](https://colibri.social/docs/developers/architecture/communities/).
  Each message pairs a full record URI with a `value` following
  [social.colibri.beta.message](https://colibri.social/docs/developers/specification/lexicons/).
  The text and creation time are required. The optional edit time also
  stays in the record. Text is limited to 2,048 UTF-8 bytes per message.
- The channel reference becomes `sourceId`. Each passage anchor includes
  the [Space authority, type and key plus writer DID, collection and key](https://atproto.com/specs/space).
  The example uses the [AT Protocol `at:space/` spelling](https://atproto.com/specs/at-uri-scheme)
  accepted by this checkout. Colibri's [architecture guide](https://colibri.social/docs/developers/architecture/spaces/)
  also shows an `at://{authority}/space/…` spelling which this wrapper does
  not parse. The author comes from the record URI. The channel has no single
  actor or inferred revision.
- The lens preserves input order and projects only attributed message text.
  No history, reply graph, facets, attachments or reactions are reconstructed.
  Bridged messages, forwards and attachment-only messages are rejected.
  The excerpt can have gaps anywhere. It carries no membership, moderation
  or deletion updates. A private channel's access controls do not follow a
  copy. Only use synthetic data here.

## Shared limits

Both examples reject duplicate anchors and blank passages. They require
1–256 passages and at most 64 KiB of selected UTF-8 strings, counting
repeated fields. Titles allow 1,024 bytes and anchors and author IDs allow
512 bytes each. The converters reject oversized projections without truncation.
