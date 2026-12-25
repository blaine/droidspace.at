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
npm run practice:start -- /tmp/practice
```

The last command starts a [practice Space](practice.md) with three invented people.
Alice owns it, Bob can write and Carol can read. It stops by itself after a day.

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

## 3. Offer and install it

Every write shows a preview first. Read it, set `APPROVAL` to its `approval`, then
repeat the same command with `--approve`. Bob publishes the lens, which tells
readers how to read a record, and then the offer.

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
says who is who. After that, `sync` shares without asking again.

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

Look at `outcome` first. With `match`, one passage has all your words. Set `CITATION`
to the `citation` of that match. With `partial`, no passage has them all, and a hit may
show only a title. Set `RESOURCE` to the `id` of the best hit under `partials`, open
the whole record and choose from its `passages`, which have a `citation` each. With
`none`, try the words that the task itself uses.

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
- It saves a record before it sends it. After an interruption it sends the same one
  again, which Droidspace doesn't duplicate.
- A failed item is counted and tried again later. It doesn't stop the others.
- If another writer can't be read, the sync goes on and names them in `unreadable`.
  `null` there means that the manager couldn't be asked or is too old to say whose
  records are missing.
- If in doubt, it waits. An item linked to a message by an unreadable writer could
  lose its link, so it is `held`: not written, tried again by every sync, and counted
  as `remaining` and not as failed. The reason names the writer. `share` refuses the
  item in the same way. If the app's own records or its offer can't be read, the run
  stops, keeps the consent and says to try again later.
- If content changed and the source's time did not, it uses its own time and sets
  `revisionBasis` to `observed`.
- After lost state, `connect` again. The next sync finds the last revision of each
  item in the Space, so nothing is repeated. It can't find out what was withdrawn.
- Its report names each shared item that failed, by the key of the latest record that
  readers have, so the owner sees which one it is. A report names up to 20. An item that
  was never shared is only counted, because its name could tell readers something that the
  owner didn't choose. Reasons stay in `status`, on Bob's computer.
- An item that disappears is `unavailable` in `status` and counts as failed for as
  long as a shared copy exists, also after `disconnect` and `connect`. The app can't
  tell why it is gone, and says nothing about it in the Space. If the app's state was
  lost, it can't tell which source a missing item came from, so it leaves it out.

- An item whose record the writer [withdrew](interfaces.md#11-a-writer-can-withdraw-what-they-shared)
  isn't shared again, whatever changes at the source, and also not after `disconnect` and
  `connect` or with `--full`. The app names its last record of an item before it shares a
  newer one, and Droidspace refuses if that record is gone. `status` lists the item under
  `withdrawn`. It doesn't count as failed.

If the very first record of an item gets no answer, the app looks at once whether it is
there. If it isn't, the next sync tries again. If the app can't look either and finds
no record later, nobody can tell a withdrawal from a record that never arrived. Then the
item is under `withdrawn` too, and its reason says so.

If a new version was shared at the moment of the withdrawal, it is still there. `sync` then
exits with 1, and its `warning` has the command that the writer runs to take it back too.

To bring a withdrawn item back, use `share` with that item. Nothing else does:

```sh
node bin.mjs --profile worker share tasks.json "$INSTALLATION" task-1
node bin.mjs --profile worker share tasks.json "$INSTALLATION" task-1 --approve "$APPROVAL"
```

What was withdrawn is only in the app's state, because no trace of it stays in the Space.
Keep that file. If it is lost or damaged, the next `connect` and `sync` share every
item in scope, also those that were withdrawn.

One sync shares up to 20 items and exits with 1 if anything failed. Schedule it
yourself. `sync --full` reads every item again, whatever its `stamp`. One profile
follows one source.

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
