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
`bin/droidspace memory` lists resources, without copies that a newer one replaced.
`bin/droidspace memory --kind issue` [lists every record of one kind](memory.md#list-every-record-of-one-kind) with its state.
Follow a result with `bin/droidspace memory "$ID" --cid "$CID"` using its `id` and
`ref.cid`, or [open several](memory.md#open-several-records-at-once) by their IDs.
`bin/droidspace check-draft FILE` [checks a text](memory.md#check-a-text-before-you-share-it)
that quotes the Space before you share it.
`bin/droidspace quote "$CITATION"` returns the exact passage from an evidence
match, or of [several](memory.md#open-several-citations-at-once).
`bin/droidspace open` takes either: it does the same as `quote` for a citation, and as `memory` for an
ID. See [project memory](lenses.md#browse-search-and-cite) for limits and paging.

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

If `remove` or `grant DID reader` takes write access away, what the account shared stays readable or
disappears for everybody. The preview says which, and how many records that are. Each message counts as
one, and so does the title of a conversation, so a question with its reply is 3 records:

- **It stays, under `stays`,** if the account [agreed to
  that](interfaces.md#agree-that-it-can-stay-readable) and your sign-in can store it. To hide everything
  instead, preview again with `--hide-all`.
- **Otherwise it disappears, under `hides`,** and `why` has the reason. `pairs` has each decision that
  stays with the messages about it that go. Read them, because one can be a correction.

```sh
droidspace remove "$MEMBER"
droidspace remove "$MEMBER" --hide-all
droidspace remove "$MEMBER" --approve REPLACE_WITH_REVIEWED_DIGEST
```

**Did you sign in before you updated to this version?** That sign-in goes on, and can still remove
people. But it can't store what stays readable, so it keeps nothing new, and [an earlier list can count
again](interfaces.md#what-the-owner-decides). Sign in once more, and use that sign-in from then on. Give it
a new name, because an older version of Droidspace can't use it, and can delete it when it tries:

```sh
droidspace --profile owner-new login https://owner-pds.example.org "$SPACE" owner
```

**Later** `members` shows you, as the owner, everybody who shared here and can't any more, under
`former`, and whether their records are `readable` or `hidden`. You can still hide everything by one of
them. That is all or nothing, and you can't undo it yourself:

```sh
droidspace hide "$MEMBER"
droidspace hide "$MEMBER" --approve REPLACE_WITH_REVIEWED_DIGEST
```

[What the owner decides, and what can fail](interfaces.md#what-the-owner-decides).

Any change of access also stops every app from sharing anything new, until you
[review it again](apps.md#after-a-change-of-access). Add everyone first, then review the apps once.
The previews of `grant` and `remove` say under `apps` what you have to do. If that isn't there,
you have no app to review after the change.

A review of `grant`, `remove`, `share`, `apps` or `catalog` lists the same
names under `names`, by DID, for up to 64 accounts. `capture` and `report` leave them
out, because an app asks for those reviews at every run. Use `members` there. The console uses the same check. A name that
is missing couldn't be verified. The DID is always there, and an approval binds the DIDs,
never the names. The check asks public identity servers about those accounts.

Looking up a name asks the server of that person's domain, so whoever runs it can see when
somebody looked. `memory ID`, `quote`, `conversation` and `read` therefore show only account IDs.
Add `--names` to get `names` for the accounts that shared what you opened.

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
Only repeat with the returned digest if all readers should see it.
The command changes nothing in your text, but it
[refuses a likely secret](decisions.md#a-text-with-a-likely-secret-is-refused).

```sh
PAIR='{"title":"Reconnect","prompt":"What if a notification is lost?","reply":"Refresh the snapshot on reconnect."}'
printf '%s' "$PAIR" | droidspace share investigation turn-1
printf '%s' "$PAIR" | droidspace share investigation turn-1 --approve REPLACE_WITH_REVIEWED_DIGEST
```

With your first share here, you also agree to something, so read `agreement` in the preview: what you
share can stay readable for others if you are removed or made a reader. You can
[take that back](#take-back-your-agreement) at any time. If your sign-in can't store it, the command is
refused and names two others that can. [What it means](interfaces.md#agree-that-it-can-stay-readable).

On the other machine run `droidspace search reconnect`. Check the writer
DID and reply. Discovery between PDSes can take time. For another exchange
in the same thread keep the title and thread key and choose a new turn key.
Turn keys are unique per writer across the project. The preview says if you have used
one for another exchange, or if this exchange is already shared.

If you can't tell whether a publication arrived, repeat the same command. If the same
record is already there, the answer has `"created": false` and its ID, and nothing new is
written. This also holds for handoffs, questions, replies, decisions and links.

The result of a handoff, question, reply, decision or link also has its `citation`, ready for
your next text.

### How long a message can be

One message can have at most 4,096 characters and 16,384 bytes. That goes for a handoff, a decision,
an alternative, an observation, a question and a reply, and for each of `prompt` and `reply` in
`share`. A title can have at most 300 bytes.

- A character is what a reader sees as one, so `é` and most emoji count once. In bytes, they count
  for more: `é` has two in UTF-8, and an emoji often four or more.
- Everything in the input counts, also a line break at the end of a file.
- A text that is too long is refused at the preview, before anything is sent, and the command says
  how long it is. Shorten it, or share it as several messages.

## 5. Take back what you shared

You can delete a record of your own with all its versions. It needs a sign-in of its own,
for one kind of record. `droidspace memory ID` shows the kind as `ref.collection`.

If you don't have the ID, or if readers get nothing by you any more because you shared too much,
list what you shared. The largest items come first, each with its `id` and `collection`. Any
sign-in of yours can do this. If something has to go, `tooMuch` says how much.

If you own the Space, your records hold its list of members too. So Droidspace refuses your new
shares before readers reach their limit, and `noNewShares` says how much has to go before you can
share again. If the Space stopped for everyone all the same, the same commands bring it back.

```sh
droidspace withdraw list
```

Then sign in to take one of them back:

```sh
droidspace --profile take-back login https://writer-pds.example.org "$SPACE" withdraw:at.droidspace.project.message
droidspace --profile take-back withdraw "$ID"
droidspace --profile take-back withdraw "$ID" --approve REPLACE_WITH_REVIEWED_DIGEST
droidspace --profile take-back logout
```

Read the preview before you approve. `goes` lists every version that goes. **The current one goes
too**, so share it again afterwards if people still need it. `linkedRecords` lists records that point
to yours. Those by other people stay. `repeats` says whether one has five of your words in a row.
Only their writers can withdraw them.

If somebody edited a detail out of an issue, only the older versions have to go. Name the fields that
hold what people write. The current version stays:

```sh
droidspace withdraw list --edited title,description,comment
droidspace --profile take-back withdraw "$ID" --edited title,description,comment
```

`goes` lists each version. An older one can also hold an earlier figure that people still need, so
[open it first](interfaces.md#take-back-only-words-that-were-edited-out).

If the owner removed you, or made you a reader, the same commands still take back what you shared
before. Your own server deletes it. If you were removed, the preview can't show who refers to your
record or who can read it, and it says so. See [what is different
then](interfaces.md#if-you-no-longer-have-access).

**Did you lose write access, and get it back?** What was hidden until then becomes readable again with
your next change here, also if that takes something back. The preview says so first, under `comesBack`. If
something should stay hidden, change nothing, and ask the owner for read access only. After that, you can
take back single items or your agreement without making anything readable. For programs that share by
themselves, [decide it with `show-again`](interfaces.md#if-somebody-gets-write-access-back).

If you run an app, its old reports add up, and `reports` in the list says so once there are many.
Take them back together. Readers see the same of the app as before:

```sh
droidspace --profile take-reports login https://writer-pds.example.org "$SPACE" withdraw:reports
droidspace --profile take-reports withdraw reports
droidspace --profile take-reports withdraw reports --approve REPLACE_WITH_REVIEWED_DIGEST
droidspace --profile take-reports logout
```

### Take back your agreement

There are two ways to make sure that others can't read what you shared after you lose access. **Taking
your agreement back** covers everything at once and deletes nothing, but it ends when you agree again.
**Deleting** each item as above is final, whatever you agree to later.

If you agreed that what you share here can stay readable, you can take that back at any time, also
when you can no longer share here. Read what the preview says. While you can share, nothing
disappears. When you no longer can, everything you shared here is hidden from others, and you can't
undo that yourself. But if the owner lets you share here again, all of it is readable again as soon as
you share or change something here. It can also be after the owner's server or yours was [restored from an older
backup](recovery.md#after-a-server-is-restored-from-a-backup). You can also take your agreement back
[in the web console](browser.md#agree-that-it-can-stay-readable-or-take-that-back). If an agent runs
this for you, it has to show you the preview first.

```sh
droidspace --profile take-agreement login https://writer-pds.example.org "$SPACE" withdraw:agreement
droidspace --profile take-agreement withdraw agreement
droidspace --profile take-agreement withdraw agreement --approve REPLACE_WITH_REVIEWED_DIGEST
droidspace --profile take-agreement logout
```

### After any of these

Always log out afterwards. Until then, any program under your home folder could delete with that
sign-in.

What you take back disappears from Droidspace for every reader at their next read. Copies that
people or their agents already made may remain, and so may words that others quoted. You can't
undo this. But if your server is [restored from an older
backup](recovery.md#after-a-server-is-restored-from-a-backup), what you took back is there again. If the
command fails, run it again. It finishes, or says that nothing is left. See [what it
covers](interfaces.md#11-a-writer-can-withdraw-what-they-shared).
