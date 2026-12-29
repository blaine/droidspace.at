# Build an app

An app brings items from one source, such as tasks or documents, into a project
Space. Everyone in the project can then search and cite them. This page starts
with an empty folder and ends with a record of your own that someone else has
cited. You need Node.js 24.12 or later and no account.

The starter already does what every app has to do. You replace two things: how to
read your source, and what a record looks like. Your app is a copy. It never
imports this repository, so you can keep it anywhere and change all of it.

## 1. Create the app

Run this in a checkout of this repository. The folder's name becomes the name of
the app.

```sh
npm ci
npm run app:new -- /tmp/orchard-notes
npm run practice:start -- /tmp/practice --new-writer
```

The last command starts a [practice Space](practice.md) with three invented people.
Alice owns it, Bob can write and Carol can read. With `--new-writer`, Bob hasn't shared
anything there yet and starts like any new account. The Space stops by itself after a day.

```sh
cd /tmp/orchard-notes
npm test
node bin.mjs inspect sample.json full task-1
```

`inspect` prints one record and writes nothing. The example source is a JSON file
of tasks. Make your own copy, open it in an editor and change the title and the
text of `task-1` to something that only you would write.

```sh
cp sample.json tasks.json
```

## 2. Sign in

Bob offers and runs the app. Alice decides whether the project uses it. In a real
project each person does this on their own machine.

```sh
export DROIDSPACE_CLI=/tmp/practice/droidspace
SPACE="$(node -p 'require("/tmp/practice/practice.json").space')"
ALICE_PDS="$(node -p 'require("/tmp/practice/practice.json").people.alice.pds')"
BOB_PDS="$(node -p 'require("/tmp/practice/practice.json").people.bob.pds')"
"$DROIDSPACE_CLI" --profile offers login "$BOB_PDS" "$SPACE" provider
"$DROIDSPACE_CLI" --profile worker login "$BOB_PDS" "$SPACE" worker:example.orchard.task
"$DROIDSPACE_CLI" --profile manager login "$ALICE_PDS" "$SPACE" manager
```

Bob's account is new here, so Bob first agrees that what the account shares can stay readable for
others if it is removed or made a reader. An account does this once in each Space, and no app can do
it for its operator. The first `agree` only shows the text and an `approval`. Read the text, set
`APPROVAL` to that value, and then run the last two commands.

```sh
"$DROIDSPACE_CLI" --profile agree login "$BOB_PDS" "$SPACE" agreement
"$DROIDSPACE_CLI" --profile agree agree
"$DROIDSPACE_CLI" --profile agree agree --approve "$APPROVAL"
"$DROIDSPACE_CLI" --profile agree logout
```

The last one ends that sign-in, because Bob doesn't need it any more. Bob can
[take the agreement back](cli.md#take-back-your-agreement) at any time.

What follows works the same way: a command that needs a review shows a preview first. Read it, set
`APPROVAL` to its `approval`, then repeat the same command with `--approve`.

## 3. Offer and install it

Bob publishes the lens, which tells readers how to read a record, and then the offer.

```sh
node bin.mjs --profile offers publish
node bin.mjs --profile offers publish --approve "$APPROVAL"
node bin.mjs --profile offers offer tasks.json
node bin.mjs --profile offers offer tasks.json --approve "$APPROVAL"
```

Set `WRITER` and `KEY` to `ref.repo` and `ref.rkey` from the last answer. Alice
checks the offer and chooses one of its presets.

```sh
"$DROIDSPACE_CLI" --profile manager apps install "$WRITER" "$KEY" full
"$DROIDSPACE_CLI" --profile manager apps install "$WRITER" "$KEY" full --approve "$APPROVAL"
"$DROIDSPACE_CLI" --profile manager apps list
```

Set `INSTALLATION` to the `cid` of the entry under `installations`. Its `limit` lists
the passages that the choice allows. Droidspace holds back everything else from every
reader. If `limit` is `null`, only the app keeps to the choice.

## 4. Share and cite your record

`connect` is the only consent that Bob gives. Its preview names the source, the
preset and every person in the project, as DID, may read, may write. `practice.json`
says who is who. After that, `sync` shares without asking again. `reports` in the preview
says what every report will tell readers: that the app shares automatically, for how long
that holds, and the name of the source if the preset allows that.

```sh
node bin.mjs --profile worker connect tasks.json "$INSTALLATION"
node bin.mjs --profile worker connect tasks.json "$INSTALLATION" --approve "$APPROVAL"
node bin.mjs --profile worker sync
```

Now read as Carol, whom the practice Space has already signed in. Set `WORDS` to a few
words from your task.

```sh
"$DROIDSPACE_CLI" --profile reader evidence "$WORDS"
```

Look at `outcome` first. With `match`, one passage has all your words. Set `RESOURCE` to
the `id` of that match and `CITATION` to its `citation`. With `partial`, no passage has
them all, and a hit may show only a title. Set `RESOURCE` to the `id` of the best hit
under `partials`, open the whole record and choose from its `passages`, which have a
`citation` each. With `none`, try the words that the task itself uses.

```sh
"$DROIDSPACE_CLI" --profile reader memory "$RESOURCE"
"$DROIDSPACE_CLI" --profile reader quote "$CITATION"
```

That is your first cited record. The citation fixes the writer, the revision and
the exact words. Change the text and `updatedAt` of the task in `tasks.json`, then
sync and quote again. The old words still resolve, and `observation` now says that a
newer record supersedes them.

```sh
node bin.mjs --profile worker sync
"$DROIDSPACE_CLI" --profile reader quote "$CITATION"
```

To stop, Bob tells readers and ends his consent. Shared records stay.

```sh
node bin.mjs --profile worker status
node bin.mjs --profile worker disconnect
```

Alice can stop the app too, without Bob. Every later `sync` then ends before it writes.
This doesn't take away Bob's access to the Space. See
[Stop and recover](apps.md#stop-and-recover).

```sh
"$DROIDSPACE_CLI" --profile manager apps disconnect example.orchard.task
"$DROIDSPACE_CLI" --profile manager apps disconnect example.orchard.task --approve "$APPROVAL"
```

## 5. Make it yours

Change these files. The others are the same for every app.

**`src/source.mjs`** reads your source with three functions.

| Function           | Returns                                                                                                                                                                                                                          |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `open(selector)`   | What the consent covers, as plain JSON: `selector`, a durable `id` for this source, and anything else, such as its name. A sync stops if any of it changes. After a new connection, only `id` tells that the source is the same. |
| `list(opened)`     | `{ id, stamp }` for every item in scope. `id` never changes. `stamp` changes with the item, such as its update time and number of comments together.                                                                             |
| `read(opened, id)` | One complete item. Throw if you can't get all of it, so that nobody cites half an item.                                                                                                                                          |

**`src/record.mjs`** has `convert`, which turns an item into a record, the presets and
the offer. Keep `revision`, `revisionBasis` and `links` as the comments there say.

**Every preset lists its `fields`.** They are the passages in `lens.json` that the
preset allows, and nothing else in a record reaches a reader. Without the list,
Droidspace can't hold the limit, and the owner is told so before they install.

- Keep `source` in every preset, or readers can't tell a newer observation from an
  older one.
- `convert` must leave out what the preset doesn't allow. Droidspace refuses the
  record otherwise, and names the fields. `npm test` checks this with your sample.
- Don't build the title from something that a preset leaves out. The title isn't a
  field. It shows, unless it contains a passage that is held back.
- If a preset doesn't promise the title, name a field to show in its place, such as
  `title: 'source'`. Then also write that text as the title. Otherwise, when an owner
  changes to this preset, titles that you shared before stay readable.
- The list limits what Droidspace shows. The whole record is still in the writer's own
  repository, so don't write what the owner didn't choose.
- A preset that allows more is a new decision for the owner. If you change `fields`,
  raise the offer `version`.

See [what a choice limits](interfaces.md#10-a-choice-limits-what-anyone-is-shown).

**`namesSource: true`** lets reports give readers the `name` that `open` returns. Both
presets of the example have it, because their offer names the source anyway. If a preset
must not tell readers what the source is called, leave it out there, and leave the name out
of the offer too.

**`lens.json`** selects the title, the revision and the passages that people can cite.
One passage has the field `source`, and its anchor is the `id` from `list`. See
[how to write a lens](lenses.md#write-a-lens). **`lexicon.json`** is the schema.

**Every path in the lens needs text in every row.** If one comment has no author,
readers get nothing of the whole item. The app refuses such an item and names the row
and the path. If an author can be missing, put those rows in a list of their own, and
give the lens a second passage with the same `field` and no `authorId`. The example
does this with `unsigned`, for `comment-3`. Readers then see that no author is recorded.
Never make one up. A record can have up to 256 passages and 64 KiB.

**`test/example.mjs`** is an invented source for the tests, with a few ways to change
it. Never put real data in it.

**`sample.json`**, **`README.md`** and **`package.json`** hold the example too. Put
invented items of your own in `sample.json`, which `test/example.mjs` reads. Then change
the `inspect` command in `README.md` and the `description` in `package.json`.

Replace `example.orchard.task` in all of them, and `example.orchard.tasks` in the
offer, with names in a domain that you control. When you later change what a record
means, raise its `format`, the lens `version` and the offer `version` together.

Then run both checks. The second starts a practice Space of its own and takes the
app through its whole life. It needs the absolute path of the checkout.

```sh
npm test
npm run practice -- "$CHECKOUT"
```

**Signing in to your source.** The starter has no sign-in, because each source has
its own. Read a token from the environment or a secret manager, or add an OAuth
sign-in and keep its tokens in a private file of their own. `open` must not return a
token, because its result is saved and shown. The Droidspace command receives only
the few variables listed in `src/port.mjs`.

## What the app does for you

These follow the [interface decisions](interfaces.md).

- It compares every preview with the consent. A new reader, another preset or a
  changed offer stops the run before a write. If `apps list` no longer says
  `installed`, the owner installs the app again first. Then use `disconnect` and
  `connect` with the new `cid`. That stop can't be reported if the readers changed.
- It saves the key of a record before it sends it, and [never sends a saved record
  again](#if-the-answer-to-a-write-is-lost). After an interruption it first finds out what became
  of it, and then reads the item again.
- A failed item is counted and tried again later. It doesn't stop the others.
- If another writer can't be read, the sync goes on and names them in `unreadable`.
  `null` there means that the manager couldn't be asked or is too old to say whose
  records are missing.
- If in doubt, it waits. An item linked to a message by an unreadable writer could
  lose its link, so it is `held`: not written, tried again by every sync, and counted
  as `remaining` and not as failed. The reason names the writer. `share` refuses the
  item in the same way. If the app's own records or its offer can't be read, the run
  stops, keeps the consent and says what helps, mostly to try again later. It checks this for
  each page that it reads, because a server can refuse one request and answer the next.
  Without that, it would take what it shared itself for withdrawn. For the same reason, it
  leaves out a broken link only if the read that shows it broken lacks nobody.
- If records are `too-large`, waiting doesn't help, and the app says so. Whoever shared them
  can [list what takes the room](interfaces.md#if-your-records-are-too-large) and withdraw what
  nobody needs.
- If its own account is `unlisted`, the app says how to get it listed again, because it can't
  do that itself. If waiting doesn't help, the operator signs in as `writer` with the same
  account and shares a new exchange with `droidspace share`. An existing conversation will do.
  The next sync then goes on with the same consent.
- If a newer manager gives a reason that the app doesn't know, the app names it and says to
  try again later, and to update the app if that doesn't help.
- If content changed and the source's time did not, it uses its own time and sets
  `revisionBasis` to `observed`.
- After lost state, `connect` again. The next sync finds the last revision of each
  item in the Space, so nothing is repeated. It can't find out what was withdrawn.
- Its report names each shared item that failed, by the key of the latest record that
  readers have, so the owner sees which one it is. A report names up to 20. An item that
  was never shared is only counted, because its name could tell readers something that the
  owner didn't choose. Reasons stay in `status`, on Bob's computer.
- Each report of a sync also says that the app shares by itself, and until when readers
  should hear from it again: 48 hours after the sync, or two intervals if that is longer.
  A sync that changes nothing says so again after about a day, so a quiet app doesn't look
  dead. `status` shows the time as `nextReportBy`. If no sync runs, readers see after that
  time that nobody knows whether the app still works. `share` and `disconnect` don't
  promise anything.
- If the owner's account runs the app, new records and most reports are refused once that
  account [has shared nearly as much as readers can load](interfaces.md#if-the-owners-records-are-too-large).
  So better give an app its own account with write access.
- Reports add up. One every five minutes makes 288 a day, and an account reaches the limit of
  50,000 records after about 173 days. Whoever runs the app can
  [take back the old ones](interfaces.md#old-reports-of-an-app) with `droidspace withdraw reports`
  before that. It needs a sign-in of its own and a review, so never give an app that sign-in.
- An item that disappears is `unavailable` in `status` and counts as failed for as
  long as a shared copy exists, also after `disconnect` and `connect`. The app can't
  tell why it is gone, and says nothing about it in the Space. If the app's state was
  lost, it can't tell which source a missing item came from, so it leaves it out.

- An item whose record the writer [withdrew](interfaces.md#11-a-writer-can-withdraw-what-they-shared)
  isn't shared again, whatever changes at the source, and also not after `disconnect` and
  `connect` or with `--full`. The app names its last record of an item before it shares a
  newer one, and Droidspace refuses if that record is gone. `status` lists the item under
  `withdrawn`. It doesn't count as failed.

When somebody edits words out of an item at the source, the older version in the Space keeps them.
Only the writer can take it back. Your app can tell its operator so: after it has shared something,
`droidspace withdraw list --edited FIELDS` names
[each item with such words](interfaces.md#take-back-only-words-that-were-edited-out), and the app's own
sign-in can run it. Name the fields that hold what people write, not a state or a time. Show the item
and the command, never the words. An empty list isn't proof that nothing is left: `unordered`,
`notCompared` and `unidentified` say what could not be compared. An older Droidspace doesn't know the
option and exits with 2.

If a new version was shared at the moment of the withdrawal, it is still there. The app then can't
tell whether somebody withdrew the item or only its older version, so it lists the item under
`undecided`. `sync` exits with 1, and its `warning` has the command that the writer runs to take the
new version back too.

### If the answer to a write is lost

The connection can drop while the app sends a record. "It isn't there" then proves nothing: the
request can still arrive, or somebody can have withdrawn the record since. If the app sent it
again, a withdrawn item would come back by itself. So `src/lost.mjs` asks the log of the
account's own server. Copy that file unchanged. A sync calls it before anything else about the
item, and once more right before a write.

If you write an app without the starter, keep these for each item, and save them before you send
anything:

| Keep                                                                  | Why                                                                         |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| The key of the last record that you know arrived                      | The next version names it, and if it is gone, somebody withdrew the item    |
| The keys of records without an answer, and when you sent the last one | It can still arrive for ten minutes                                         |
| `rev` from the preview of the first of them                           | Only a position from before the first write shows every withdrawal after it |
| That the item was withdrawn, or that nobody can tell                  | No trace of that stays in the Space                                         |

What the answers mean is in the table under [After a capture without an
answer](interfaces.md#after-a-capture-without-an-answer). The starter follows it, and is simpler
in two places. Where the table compares two times, the starter asks a person. And once a write is
confirmed, it no longer asks about earlier ones of that item. If one of those arrives after all,
more than ten minutes late, and after somebody withdrew the item, no run says so.

- **It arrived:** the next sync goes on from it.
- **It isn't there:** the item is `held` and counted as `remaining` for ten minutes, because the
  request can still arrive. Until then the app decides nothing, also if the older version is gone.
- **It never arrived in that time:** the next sync reads the item again and shares what the source
  says now. Nobody has to do anything.
- **Somebody withdrew it:** the item stays away, under `withdrawn`.
- **Nobody can tell:** the item stays away, under `undecided`, and counted as `remaining`, also if the
  source no longer lists it, so readers see that something waits. This happens if the server no longer has
  that part of its log, or if an older version was withdrawn and the new one is there. The reason
  has the command for a version that is, or can be, still there. If somebody withdrew the item, run
  that command, and the next sync that finds this in the log lists the item under `withdrawn`. If
  nobody did, `share` it by hand as below.

With Droidspace 0.10.0-preview.17 or older, which has no `apps history`, every lost answer ends
like the last case. So update Droidspace for the app's account first.

Two things here are assumed, not proven. A server loses only the old end of its log: one that was
restored from a backup can say that a withdrawn record never arrived. And no request arrives more
than ten minutes after it was sent. If one brings back a withdrawn item within a day, the app
still notices and says so, unless it had shared the item again in between.

### Bring a withdrawn item back

Use `share` with that item. Nothing else does:

```sh
node bin.mjs --profile worker share tasks.json "$INSTALLATION" task-1
node bin.mjs --profile worker share tasks.json "$INSTALLATION" task-1 --approve "$APPROVAL"
```

What was withdrawn is only in the app's state, because no trace of it stays in the Space.
Keep that file. If it is lost or damaged, the next `connect` and `sync` share every
item in scope, also those that were withdrawn.

### Run it

One sync shares up to 20 items and exits with 1 if anything failed. Schedule it
yourself. If two syncs are more than a day apart, give `connect` the hours between them,
for example `--every 72`. It takes up to 168. `sync --full` reads every item again,
whatever its `stamp`. One profile follows one source.

To review a single item instead, use `share` with the source, the installation and the
item's ID, without `connect`. Add `--message` and the ID of a project message to link
the two. Later records of that item keep the link. It is left out only if the message
was changed or removed.

In a real project, the same commands use the `droidspace` command and accounts of your
own. See [Space apps](apps.md#bring-an-app) for the roles.

## Clean up

From the checkout, stop the practice Space, then delete both folders and
`~/.orchard-notes`, which holds the app's progress. An app with another name keeps its
progress in a folder of that name.

```sh
npm run practice:stop -- /tmp/practice
```
