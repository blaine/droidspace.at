# Give a new collection a readable view

A lens is a small, reviewed JSON description of how to read a
collection. An application writes its own records with its own account and
grants. A project owner or a local reader enables the lens to browse those
records, search individual passages and cite an exact observation. The
publisher never needs the reader's credentials or a change to its client.

For a complete example, see the [independent publisher](../examples/field-notes/app.mjs)
and its [lens file](../examples/field-notes/lenses.json). The publisher's
JavaScript runs on the publishing side only. The reader needs just the JSON.
The [integration test](../test/independent-lens.test.mjs) installs that file
after publication against the same Space and warm repository cache.

## Enable a mapping for a whole project

A writer can publish one mapping from this file format into a Space.
After [owner review](catalog.md), compatible readers discover the pinned
release on their next read. Local files still work and take precedence
for the same collection. The `at.droidspace.lens` namespace is reserved.

## Write a lens

Suppose a lab already writes reports like this one. Save this sample as
`report.json` to try the mapping without a Space.

```json
{
  "$type": "org.example.lab.report",
  "format": "report/1",
  "meta": { "title": "Field log", "by": "sample-team", "etag": "rev-1" },
  "sections": [
    { "id": "first", "body": "Same text.", "by": "dev-1" },
    { "id": "second", "body": "Same text.", "by": "dev-2" }
  ],
  "links": [],
  "attachments": [{ "name": "plot.png" }]
}
```

Save this mapping as `lab.json`. The top-level version describes the lens
file format. Each lens has a separate positive integer version chosen by its
author. The `when` condition identifies the source record format.

```json
{
  "version": 1,
  "lenses": [
    {
      "collection": "org.example.lab.report",
      "version": 1,
      "when": { "path": "format", "equals": "report/1" },
      "kind": "report",
      "title": "meta.title",
      "actor": "meta.by",
      "revision": "meta.etag",
      "losses": ["Attachments omitted"],
      "passages": [
        {
          "each": "sections",
          "field": "section",
          "anchor": "id",
          "text": "body",
          "authorId": "by"
        }
      ],
      "relations": [{ "each": "links", "kind": "cites", "target": "ref" }]
    }
  ]
}
```

The two identical sentences have different anchors. Reordering the
sections preserves their source identifiers. Any change to the original
record, including an attachment change, changes its CID and requires a
fresh citation.

From the checkout after `npm ci`, use this local check to inspect the file
and its digests before reading a Space. It does not need an account.

```sh
export DROIDSPACE_LENSES="$PWD/lab.json"
bin/droidspace lenses
bin/droidspace lenses preview < report.json
```

The offline preview accepts one JSON record up to 128 KiB on stdin.
Inspect the projected passages, claimed links and limitations. The sample
has no verified writer or CID, so the preview cannot issue citations.
No account or connection to the original application is required.

For the example above the digest is
`0be39df9d012881a4bd0fb0299ff235e2bf86830699ffa65126e0dacfcb44805`.
Use the same reviewed file in each reader process. Protect it from
unreviewed changes. An unset variable adds no local overrides.
Removing a local lens restores the project
selection for that collection on the next read. Copies already retained by readers
can persist. Changing lenses never grants or withdraws Space access.

## Browse, search and cite

Try `npm run demo:memory -- --html juniper.html` and open the new file.
The demo starts a private disposable network, publishes synthetic records,
loads a lens and verifies two distinct citations after a fresh read. It
compares the reader files before and after installation. The HTML contains
two static projections for offline comparison. It cannot check current access.

For an optional local override, set `DROIDSPACE_LENSES` in each reader's environment.
Use an absolute path owned by the user or operator. You can start with
`{"version":1,"lenses":[]}` and atomically replace that file after review.
The CLI, [console](../web/README.md) and [MCP server](../mcp/README.md) load
the file on each project memory request. The server applies its reviewed
mappings across projects. Only verified owner selections can enable shared mappings. To read
new records, the application needs its own authorized publication path.

With an existing [project profile](cli.md), try these commands from the
checkout root. Substitute IDs and citations from your own results.

```sh
bin/droidspace memory
bin/droidspace memory --after "$NEXT"
bin/droidspace memory --all
bin/droidspace evidence reconnect
bin/droidspace memory "$ID" --cid "$CID"
bin/droidspace quote "$CITATION"
```

- Browse pages contain up to 50 resources. Use `next` when present. Each
  page is a new read, so restart browsing to see what was added meanwhile. An item
  that gets a newer copy between two pages keeps its place in the list.
- The list leaves out [superseded copies](memory.md#tell-old-observations-from-new-ones)
  and says how many. Add `--all` to list them too, on every page.
- Evidence searches locally in the authorized projection. It normalizes
  case and Unicode, matches all terms in one passage and favors exact
  identifiers. It returns up to 20 excerpts and an `outcome` that separates
  [full, partial and missing matches](memory.md#search-every-application). The browser groups matches by
  resource and also filters by metadata. Neither needs an external index.
- Use a match's `citation` for an exact passage. It binds the Space, writer,
  collection, key, record CID, lens digest, field, anchor and full text.
  The browser checks the open snapshot. Reload or use the CLI or MCP for a
  fresh check. A citation cannot grant access or retrieve an old revision.
  Store the Space reference alongside it to identify where to resolve it.
- A related resource has both a stable `id` and a `cid` when linked. Pass
  both to detect changes between reads. An ID alone requests current data.
  Source actors are claims in the record. The verified writer is `ref.repo`.
- A read stops above 100,000 passages or 64 MiB of projected resources.
  Check `omitted` for rejected records. Collections without a mapping are
  ignored. Treat all shared text as untrusted.

### Cite across mapping versions

A citation covers the lens digest, so a new mapping gives every passage a new
citation. When the active project mapping does not reproduce a citation,
`quote` tries up to 16 other releases that the owner enabled for that
collection before, the most recent choice first. A release counts only if the
owner's verified selection history names it, it is still published unchanged,
and its publisher is a project writer and also made the active mapping. The Space, writer, record CID and passage must
all match exactly. The result then has `earlierMapping` with the `version`,
`digest` and `publisher` that were used, and the `current` version and digest.
Search, browsing and the web
reader use the active mapping only. A local override, a disabled mapping,
another writer's copy or a release that the owner never enabled does not
resolve the citation. If the owner's choice for an app
[limits what readers are shown](interfaces.md#10-a-choice-limits-what-anyone-is-shown),
an earlier mapping shows no more than the choice does.

This is a read-only mapping format. It runs independently of Panproto,
Jetstream and Diderot. Search uses an in-memory scan on each snapshot.
The existing bb conversation reader and its recall ranking remain separate.

## How selection works

- Choose one exact collection NSID per lens. A document allows at most one
  route per collection, including case variants. Built-in project and
  connector collections, their subnamespaces and `com.atproto` are reserved.
  The record's `$type` must equal the selected collection.
- Use a source field that distinguishes incompatible revisions as
  `when.path`. Its value must match `when.equals` exactly, including type.
  Use a nonempty string or safe integer. A reader skips records with
  unknown formats. Keep separate reviewed files for incompatible mappings
  of the same collection.
- Paths select named object fields with dots between them. A path has
  one to eight segments. Each starts with an ASCII letter or underscore
  and can contain ASCII letters, digits, underscores and hyphens, up to
  64 characters. Prototype properties, accessors, numeric indexes, wildcards,
  expressions, network requests and dynamic imports are unsupported.
- `kind`, `field` and relation `kind` are literal labels. Start with a lowercase
  ASCII letter and use ASCII letters, digits, hyphens or underscores up to
  48 characters. The reader reserves the passage field `title`.
- `title` selects a string from the record. Optional `actor` and `revision`
  select the publisher's reported author and source revision. They are
  separate from the authenticated writer and verified record CID. To let
  readers [order observations of one item](memory.md#tell-old-observations-from-new-ones),
  give one passage the field `source` with the item's durable ID as its
  anchor, and select a UTC update time as `revision`. For that passage's text,
  use something short that names the item to a person, such as its URL or key.
  Don't repeat the title or put an answer there.
- If content changed and the source's own time did not, the app puts the time at
  which it saw the change in the field that `revision` selects. Record that in
  another field with a name of your choice, such as `"revisionFrom": "observed"`,
  so that anyone who reads the record can tell. No reader interprets that field,
  and the lens doesn't need to select it.
- In passage and relation mappings, `each` selects an array at a root path.
  The remaining paths start at each array element. Omit `each` for a single
  mapping relative to the root, such as
  `{"field":"summary","anchor":"uuid","text":"summary"}`.
  Passage order follows the mapping list, then the times below if a mapping names them, and
  then the source array.
- Select a durable source ID as `anchor`. Every `(field, anchor)` pair must
  be unique within a record. Passage text is preserved verbatim. Optional
  `authorId` records a source attribution for that passage.
- Optional `createdAt` and `updatedAt` select when a passage was written and when it last
  changed, such as `"updatedAt": "editedAt"`. Readers see them beside the words. The rows of
  one passage mapping then stand in the order in which they were written, or last changed if
  you don't name `createdAt`. Every row needs a UTC date and time there. If the source has
  only one time for the whole item, leave these out and use `revision`. A Droidspace from
  before these two properties refuses the whole mapping, so update every reader first.
- To share names of writers, give them passages of their own, so that a choice can hold them
  back. **Never put a name into `authorId`**, which no choice holds back. Two field names have
  a meaning for this in every lens, and readers show them beside the words of the writer:
  - `authorName`, with the writer's `authorId` as its `anchor`. To name the writer of one
    passage only, use the anchor of that passage.
  - `authorLabel`, for the label of an app, with the anchor and the `authorId` of the
    passage that it belongs to.

  A search for words leaves both out.

- Each relation `target` selects an object containing exactly `space`,
  `repo`, `collection`, `rkey` and `cid` strings in AT Protocol format.
  The application supplies the complete reference. A relationship can
  resolve only when the target is visible at that exact revision in the
  same authorized snapshot. A missing target, different Space or revision
  mismatch leaves the edge unresolved. A claim that two records are related
  remains the writer's claim.
- State what the view loses in `losses`, including excluded fields and
  missing semantics. An opened record says that something is left out, and
  [its mapping lists it](memory.md#see-what-a-mapping-leaves-out).
  Unselected data stays in the original record. Anyone
  able to read that record may have access to those fields through another
  client. A lens provides no field-level access control.

## Validation and limits

A configuration error rejects the file. Use a regular UTF-8 JSON file
up to 64 KiB. The final path must not be a symlink. Extra keys, duplicate
object properties and conflicting routes fail validation. Each selected
path is required, including paths named by optional mappings when present.
An empty array is valid provided the record yields at least one passage.
A missing, malformed, duplicate or oversized selection omits the whole
record. The reader continues with other records. The envelope and selected
fields are checked independently of the publisher's full Lexicon.

| Item                                   | Limit                                           |
| -------------------------------------- | ----------------------------------------------- |
| Lenses per document                    | 32                                              |
| Path or format string                  | 512 UTF-8 bytes                                 |
| Loss descriptions                      | 1–8 strings, up to 256 UTF-8 bytes each         |
| Passage and relation mappings per lens | 1–16 and 0–8 respectively                       |
| Passages and relations per record      | 1–256 and 0–64 respectively                     |
| Title                                  | 1,024 UTF-8 bytes                               |
| Anchor, actor, revision and author ID  | 512 UTF-8 bytes each                            |
| Selected record strings combined       | 64 KiB, including text and pinned target fields |

Selected strings must be well-formed Unicode and contain at least one
non-whitespace character. Bump the lens version when changing interpretation.
A lens digest covers the entire descriptor, including the version guard and
loss descriptions. It uses SHA-256 over the UTF-8 bytes of compact
`JSON.stringify({version: 1, lens: descriptor})` after sorting all object
keys inside the descriptor in ascending ASCII order. Array order is significant.
The digest identifies the mapping independently of its location and other
installed lenses. It supplies no publisher authentication. Review the actual
mapping before enabling it.

Version 1 handles direct projections from named fields and arrays. Parsing
a proprietary grammar, joining spans, inferring decisions, executing custom
code or writing edits back to the source is outside this language. Publishers
can expose already parsed passages with stable IDs in their own records.
