# Follow a Linear issue into Droidspace

An issue can point to a conversation, a test result or the decision that led
to a commit. The team chooses how much of Linear belongs in its project Space.
The connector only reads Linear. It writes the association under the importing
account in Droidspace.

Try the local walkthrough from a checkout with Node 24.12 and Git.

```sh
npm ci
npm run demo:linear
```

The demo simulates a Linear API response. Three disposable PDSes serve real
OAuth grants and a private Space. The demo preserves two observations of an
issue as it reopens. A third person with a Space login can follow the evidence
to a real commit in a temporary Git repository. No Linear account is required.

## Choose what to share

- **Reference** stores the Linear workspace UUID, issue UUID and human-readable
  key alongside a pinned Droidspace message. Readers can use their own Linear
  access to look up the current issue, including its URL after a rename.
- **Capture** adds the title, description if present, workflow state and Linear
  update time. Include `--comments` to add the returned comments, their IDs,
  update times, parent and author IDs where available. No files are downloaded.
  Markdown may itself contain links, quotes or other sensitive information.

A capture becomes project history. Anyone who can read the Space can read it
without a Linear account, including future members. Changing access in Linear
does not remove that copy. An observation records what the importer reported
seeing. Another capture after an edit adds a record. The issue can reopen
without changing the decision.

## Connect a real project

Use an existing private `at.droidspace.project` Space where you have write access.
Keep your usual bb or CLI login. The **linear** profile is an additional PDS
login with Space read access and permission to create only connector records.
Set `PDS` and `SPACE` to your PDS origin and full Space URI. Use a machine that
can handle the CLI's browser callback.

```sh
bin/droidspace --profile issues login "$PDS" "$SPACE" linear
bin/droidspace --profile project search reconnect
```

Replace `project` with your normal profile. Pick the full ID of a message or
decision from search and set `MESSAGE` to it. Use your secret manager to
supply either `LINEAR_API_KEY` or `LINEAR_ACCESS_TOKEN` in the connector's
environment. Use a read-only key or an existing OAuth access token. The CLI
does not acquire or refresh Linear credentials. See
[Linear API authentication](https://linear.app/developers/graphql).

You can test an issue key or UUID **before logging in to Droidspace**.
These commands only contact Linear and print the selected content to your
terminal. Replace `ENG-42` with your issue.

```sh
bin/droidspace linear inspect ENG-42
bin/droidspace linear inspect ENG-42 --comments
```

To link the issue to a message, preview one of these alternatives.

```sh
bin/droidspace --profile issues linear reference ENG-42 "$MESSAGE"
bin/droidspace --profile issues linear capture ENG-42 "$MESSAGE" --comments
```

Check the writer, audience, local message and exact record under `value`.
Repeat the chosen command with its full approval digest.

```sh
bin/droidspace --profile issues linear capture ENG-42 "$MESSAGE" --comments --approve "$APPROVAL"
```

Approval fetches the source again. Changes to the selected data, roster or
message revision require another preview. The write uses a content-derived
record key. If interrupted, check the Space before retrying. Once the record
is visible, repeating the same approved import returns its existing ID.

## Follow the link

```sh
bin/droidspace --profile project linear list ENG-42
bin/droidspace --profile project read "$MESSAGE"
bin/droidspace --profile project linear resolve "$LINK_ID"
```

The list has only what this connector shared. An app, such as the Linear app, shares
issues in its own form, and the list can be empty although they are there. Find those
with `droidspace search ENG-42`, or browse everything with `droidspace memory`.

List accepts the stored key, issue UUID, link ID, message ID or no filter.
Check workspace and writer when keys overlap. Only resolve contacts Linear,
using the caller's credential and checking the workspace and issue UUID.
Use the returned link ID, not the issue UUID, for resolve.

Agents can use the read-only [MCP tool](../mcp/README.md) `linear` with an exact
query and then `read` on the linked message and Git records. Check the message
revision against `target.cid` before citing it. A changed or missing target
leaves the import visible with no Git backlinks. No model is run automatically.

## Preview limits

- Experimental local schema `at.droidspace.source.linear`. No new public
  Lexicon registration. The PDS must accept an unknown collection. The
  existing bb views, native search and project archive omit these records.
- One selected issue per command. No workspace crawler, webhook, deletion
  propagation or Linear write-back. The connector refuses partial GraphQL
  results, more than 25 requested comments and records over 64 KiB.
- Results include up to 20 observations and 10 direct Git links per target.
  Retrieval order does not establish which observation is current. Use
  resolve for current source information. Text is untrusted.
