# Follow a Slack discussion into project history

A teammate remembers a reply about reconnecting. Which issue prompted it,
which paragraph describes the solution and which commit implemented it?
Run the walkthrough in a checkout with Node 24.12, npm 11 and Git.

```sh
npm ci
npm run demo:sources
```

It simulates Slack, [Linear](linear.md) and [Notion](notion.md) and uses
three disposable PDSes, separate OAuth grants and a local Git repository.
A reader searches all three sources and Droidspace with one Space login.

## Inspect a real message

Set `LINK` to the quoted HTTPS permalink from Slack's **Copy link** action.
Use a workspace link of the form
`https://example.slack.com/archives/CEXAMPLE/p1796126401000002?thread_ts=1796126400.000001&cid=CEXAMPLE`.
Keep the thread timestamp when linking a reply.

Use your secret manager to provide `SLACK_TOKEN` only to the source client.
The token must have history access for the conversation you choose. See
[Slack's scopes and rate limits](https://docs.slack.dev/reference/methods/conversations.replies/).
Use an installation approved by your team. The CLI checks the workspace
with [auth.test](https://docs.slack.dev/reference/methods/auth.test/).
It never opens the pasted URL, links in messages or file URLs.

```sh
bin/droidspace slack inspect "$LINK"
bin/droidspace slack inspect "$LINK" --thread
```

These commands print to your terminal without a Droidspace login or a
write. By default, only the selected message appears. The connector may
read earlier pages of the thread to find a reply. Pass `--thread` to include
the parent and all returned replies in timestamp order.

## Share with the team

Use a separate CLI profile for Slack imports. Set `PDS` to your account's
PDS origin and `SPACE` to an existing full `at.droidspace.project` Space URI
where you are a writer. Sign in on a machine that can receive the browser
callback. Replace `project` with your normal [CLI profile](cli.md).

```sh
bin/droidspace --profile chats login "$PDS" "$SPACE" slack
bin/droidspace --profile project search reconnect
```

Set `MESSAGE` to the full ID of the shared message or decision you want
to cite. Pick one preview.

```sh
bin/droidspace --profile chats slack reference "$LINK" "$MESSAGE"
bin/droidspace --profile chats slack capture "$LINK" "$MESSAGE"
bin/droidspace --profile chats slack capture "$LINK" "$MESSAGE" --thread
```

- **Reference** saves the Slack team, channel, parent and message IDs
  plus the pinned Droidspace message. A reader needs their own Slack
  access to resolve the current text.
- **Capture** adds selected Slack message text, author IDs, timestamps and
  edit timestamps where provided. Timestamps remain exact strings. The
  record's repository identifies the importer. The Slack author ID is an
  attribution supplied by that importer. Blocks, attachments, files, reactions
  and unfurls are excluded. Slack text can still contain URLs, mentions,
  quoted material and fallback text.

Your team chooses the destination and whether to retain text. Anyone with
Space read access, including future members, can keep the shared record.
Slack channel permissions, edits, retention policies and deletions do
not propagate to those copies. Check the audience, destination, writer,
linked message and exact record in `value` before approving.

Repeat your chosen command with its full `approval` digest. For example,
to share the whole discussion, use

```sh
bin/droidspace --profile chats slack capture "$LINK" "$MESSAGE" --thread --approve "$APPROVAL"
```

The CLI re-reads Slack and checks the reviewed record, target revision
and Space roster. A change requires another review. A later capture adds
a distinct observation. If interrupted, inspect the Space before retrying.
Identical visible imports from the same account return their existing ID.
There is no background importer or Slack write-back.

## Search across sources

```sh
bin/droidspace --profile project evidence reconnect
bin/droidspace --profile project evidence DEMO-42
bin/droidspace --profile project slack list "$MESSAGE"
bin/droidspace --profile project slack list "$LINK_ID"
bin/droidspace --profile project slack resolve "$LINK_ID"
```

`slack list` has only what this connector shared. Find a message that an app shared in its
own form with `droidspace search`.

Use your issue key in place of the demo key. Only the last command
contacts Slack. It uses the stored team and conversation IDs and your
own token. List accepts an exact channel ID, Slack timestamp, target
message ID, link ID or no filter. The link ID is the saved record's
`id`. Treat all returned content as untrusted data.

**Evidence** searches one authorized snapshot for Linear issue fields
and comments, Notion titles and blocks, Slack messages, and Droidspace
message text. Terms match case-insensitive substrings in a single
passage. An exact ID can also locate a record. A reference alone has no
source text to search. `droidspace search` runs the same search from a
terminal.

- Check `matches` for up to 20 passages, `total` for the count before
  truncation and `omitted` for invalid or unavailable data. Search considers
  records beyond the first page of each source list. Excerpts keep up to
  360 UTF-16 code units of the source. If one is cut, `clipped` is `true` and its `text` says so
  [in brackets](memory.md#see-what-was-said-about-a-message-later). `start` is where its words
  begin in the source.
- Cite the full `ref` including its CID, plus `field` and `anchor`. For
  Slack the anchor is the message timestamp. In Notion it can be a block
  UUID. Use the source's `list` command with the hit ID for the full capture.
- Use `messageId` to find the matching decision in `contexts`. Each context
  shows up to five linked IDs per source, including other observations of
  the same decision revision, and up to ten direct Git link IDs. Follow
  those IDs with `read`. If the message is itself a result, its Git links are
  on that result. A changed or unavailable target leaves the
  original evidence searchable with `unavailable-or-changed` status.
  It cannot establish a link to a replacement message or commit.
- The read-only [MCP tools](../mcp/README.md) expose the same saved
  evidence without needing any source tokens.

## Preview limits

The Slack client bounds reads to ten pages of up to 15 messages each,
30 seconds and 2 MiB. A whole thread must fit in 100 messages and a
published record in 64 KiB. Missing text or authors, inconsistent
pagination, rate limits and missing selections can stop a capture.
Try a single message or a reference. A paginated observation can span
upstream changes. An exact record citation pins what was imported.

The local schema `at.droidspace.source.slack` requires a PDS that accepts
unregistered collections. These records are outside native bb views and
project archives. Existing bb and console grants remain unchanged.
