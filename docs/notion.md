# Trace a decision to a Notion passage

Start with a Linear issue, follow its linked decision to the exact Notion
paragraph behind it, then find the commit. Two identical sentences have
different block IDs. A later edit leaves the earlier capture quotable.
Try the walkthrough with Node 24.12, npm 11 and Git.

```sh
npm ci
npm run demo:sources
```

The walkthrough simulates the source APIs and runs a disposable private
Space across three local PDSes. It needs no credentials.

## Inspect a real page locally

Give a read-only Notion connection access to the page. Supply
`NOTION_TOKEN` through your secret manager. Set `PAGE` to a page UUID or
an HTTPS notion.so or notion.site URL ending in a page ID. Use a link
with a `#` followed by the block UUID to select a single paragraph.
Quote the URL so shell characters are preserved.

```sh
bin/droidspace notion inspect "$PAGE"
```

This prints the selected content to your terminal. It requires no
Droidspace login and writes nothing to either service. The CLI reads the
page tree even for a block selection to verify membership. It sends requests
only to the Notion API. See [Notion connection access](https://developers.notion.com/docs/authorization)
and [listing block children](https://developers.notion.com/reference/get-block-children).

## Choose what goes into the project

Use an existing `at.droidspace.project` Space where you have write access.
Set `PDS` to your PDS origin and `SPACE` to the full Space URI. On a
machine with a browser, create a separate CLI profile for these imports.
It requests Space read access and permission to create Notion records.
Replace `project` with your ordinary project profile.

```sh
bin/droidspace --profile pages login "$PDS" "$SPACE" notion
bin/droidspace --profile project search reconnect
```

Set `MESSAGE` to the full ID of a shared message or decision. Preview
the mode that suits this project.

```sh
bin/droidspace --profile pages notion reference "$PAGE" "$MESSAGE"
bin/droidspace --profile pages notion capture "$PAGE" "$MESSAGE"
```

- **Reference** records the page ID, optional block ID and pinned message.
  Readers need their own Notion access to see the current document.
- **Capture** also retains the page title, edit time and selected blocks.
  For a block link this includes just that block and its parent ID, even
  when the block has children. Every Space reader, including future
  members, can keep the capture without Notion access. Changing permissions
  or deleting the page in Notion leaves existing copies intact.

Check the destination, importing account, audience, local message and
exact record in `value`. To publish, repeat your chosen command with
its full `approval` digest. For a capture, use

```sh
bin/droidspace --profile pages notion capture "$PAGE" "$MESSAGE" --approve "$APPROVAL"
```

The CLI reads the source again. A change to the proposed record, linked
message revision or audience requires fresh review. Repeating an identical
approved import under the same account returns the existing record once
visible. Check the Space after an interruption. An edit can be captured
as a new observation. Nothing runs in the background or writes to Notion.

## Read and cite

```sh
bin/droidspace --profile project notion list "$MESSAGE"
bin/droidspace --profile project notion quote "$LINK_ID" "$BLOCK_ID"
bin/droidspace --profile project notion resolve "$LINK_ID"
```

The list has only what this connector shared. Find a page that an app shared in its own
form with `droidspace search`.

List also accepts a page or block UUID, link ID or no filter. It returns
up to 20 observations with up to 10 Git links each. Use the observation's
`id` as `LINK_ID` and one of its `capture.blocks[].anchor` values as
`BLOCK_ID`. Quote returns the saved passage. Cite its `ref` including the
CID plus the block anchor. If the message is unavailable or changed, the
capture stays readable with a warning status and no Git backlinks.
Only resolve needs a Notion token to check the current source. Treat all
text as untrusted. Agents can use [read-only MCP tools](../mcp/README.md).

## What a capture proves

The record identifies the importer and pins the data they supplied. The
connector checks the page edit time before and after traversal, but a
paginated read can span multiple upstream states. The CID authenticates
the observation, without establishing a complete historical Notion version.

The `notion-text/1` view joins plain text spans from headings, paragraphs,
lists, to-dos, toggles, code, quotes and callouts. It preserves block IDs,
parents, edit times and checkboxes. Other block types appear in `omitted`
with their IDs. Formatting, link destinations, media, comments and other
properties are excluded. Subpages, synced blocks and relations are never
followed. Plain text may still contain sensitive material.

Reads use [API version 2026-12-01](https://developers.notion.com/reference/versioning).
Limits per read are 45 seconds, 40 requests, 4 MiB, 512 blocks and ten
levels. A shared record must fit in 64 KiB. Use a page reference for a
large document. The experimental collection `at.droidspace.source.notion`
requires a PDS that accepts unknown collections. It has no registered
public Lexicon yet. Native bb search and project archives omit these records.
