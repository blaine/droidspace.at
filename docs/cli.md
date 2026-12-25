# Start a project with a friend using the CLI

From a trusted [source checkout](../README.md#try-it-without-an-account), run `npm ci` once.

To test a [Linear issue](linear.md) or [Notion page](notion.md) before
creating a Space, run `bin/droidspace linear inspect ENG-42` with your own
issue key or `bin/droidspace notion inspect "$PAGE"` with your page link.
Each needs only its source credential. For synthetic data, try `npm run demo:sources`.

For [Slack](slack.md), use `bin/droidspace slack inspect "$LINK"`.
For [GitHub](github.md), use `bin/droidspace github list OWNER/REPO` and
`bin/droidspace github inspect "$URL"` with an authenticated GitHub CLI.
For automatic updates, [connect one repository](github.md#sync-a-repository)
to the GitHub source profile and run `github sync --watch`.
With a project login, `bin/droidspace evidence reconnect` searches saved
material from these sources, Droidspace and [configured applications](lenses.md)
in one read. Use `bin/droidspace lenses` to inspect local configuration offline.
`bin/droidspace memory` lists resources. Follow a result with
`bin/droidspace memory "$ID" --cid "$CID"` using its `id` and `ref.cid`.
`bin/droidspace check-draft FILE` [checks a text](memory.md#check-a-text-before-you-share-it)
that quotes the Space before you share it.
`bin/droidspace quote "$CITATION"` returns the exact passage from an evidence
match. See [project memory](lenses.md#browse-search-and-cite) for limits and paging.

Results are JSON, indented on a terminal and on one line when piped.

Use the [project catalog](catalog.md) to offer and enable a lens once for
the team, or import a reviewed community record. Ordinary reader profiles
pick up project selections without a local file.

Each participant needs a Spaces-enabled PDS with OAuth, an account and a
browser. Use separate accounts and separate OS users or machines. If you use
a remote bb server, run the CLI there and [forward the callback port](hosting.md#remote-bb-servers).
For normal use, keep the checkout in place. Run these lines in each shell
from its root after `npm ci`.

```sh
export PATH="$PWD/bin:$PATH"
export DROIDSPACE_PROFILE=garden
droidspace help
```

## 1. Create the Space

The owner substitutes their PDS origin and a project key. Open the private
sign-in link in your browser and verify the permissions. Keep the returned
Space URI. Only the owner runs `create`, once per project.

```sh
droidspace login https://owner-pds.example.org garden owner
droidspace create
droidspace doctor
```

## 2. Invite a writer

Verify your collaborator's account DID with them independently. Replace
the example below. For read-only access use `reader` in both the grant and
the collaborator's login. Check the existing audience and intended change,
then paste the full `approval` digest into the second command.

```sh
MEMBER='did:web:writer.example.org'
droidspace grant "$MEMBER" writer
droidspace grant "$MEMBER" writer --approve REPLACE_WITH_REVIEWED_DIGEST
droidspace members
```

`members` works with every sign-in, including those for one source or app. It shows
an account's `name`, such as `@alice.example.org`, if its handle can be verified now.
A review of `grant`, `remove`, `share`, `apps` or `catalog` lists the same
names under `names`, by DID, for up to 64 accounts. `capture` and `report` leave them
out, because an app asks for those reviews at every run. Use `members` there. The console uses the same check. A name that
is missing couldn't be verified. The DID is always there, and an approval binds the DIDs,
never the names. The check asks public identity servers about those accounts.

Send the exact Space URI and role privately. New readers can see available
earlier history. An agent that only leaves handoffs can use the narrower
[`handoff` sign-in](decisions.md#give-an-agent-only-what-a-handoff-needs) with a
writer's account. Anyone who can run commands with your credentials can also
generate approval digests. Keep approval under human control.

## 3. Join from a different account

The collaborator replaces the URI with the one they received and signs in
at **their own** PDS. The URI alone grants no access.

```sh
SPACE='at:space/did:web:owner.example.org/at.droidspace.project/garden'
droidspace login https://writer-pds.example.org "$SPACE" writer
droidspace doctor
```

Check the account, destination and member DIDs on both machines. A successful
login alone cannot confirm project access. If access fails, compare the DID
from `droidspace whoami` with the owner's roster.

## 4. Verify a first exchange

On a writer's machine, preview the exact exchange. Review every field.
CLI sharing sends the text you supply without the bb plugin's filtering.
Only repeat with the returned digest if all readers should see it.

```sh
PAIR='{"title":"Reconnect","prompt":"What if a notification is lost?","reply":"Refresh the snapshot on reconnect."}'
printf '%s' "$PAIR" | droidspace share investigation turn-1
printf '%s' "$PAIR" | droidspace share investigation turn-1 --approve REPLACE_WITH_REVIEWED_DIGEST
```

On the other machine run `droidspace search reconnect`. Check the writer
DID and reply. Discovery between PDSes can take time. For another exchange
in the same thread keep the title and thread key and choose a new turn key.
Turn keys are unique per writer across the project.

If you can't tell whether a publication arrived, repeat the same command. If the same
record is already there, the answer has `"created": false` and its ID, and nothing new is
written. This also holds for handoffs, questions, replies, decisions and links.

## 5. Take back what you shared

You can delete a record of your own with all its versions. It needs a sign-in of its own,
for one kind of record. `droidspace memory ID` shows the kind as `ref.collection`.

```sh
droidspace --profile take-back login https://writer-pds.example.org "$SPACE" withdraw:at.droidspace.project.message
droidspace --profile take-back withdraw "$ID"
droidspace --profile take-back withdraw "$ID" --approve REPLACE_WITH_REVIEWED_DIGEST
droidspace --profile take-back logout
```

It disappears from Droidspace for every reader at their next read. Copies that people or
their agents already made may remain, and so may words that others quoted. This can't be
undone. If the command fails, run it again. It finishes, or says that nothing is left. See
[what it covers](interfaces.md#11-a-writer-can-withdraw-what-they-shared).
