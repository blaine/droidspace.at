# Interface decisions

Short contracts between the core, independent apps and optional indexes.
Each one is a working decision with a reason. Change it here first, then in
code. [Space apps](apps.md) and [lenses](lenses.md) describe what ships today.
Items marked **planned** are agreed but not yet in this checkout.

## 1. The Space is the record. Everything else is a lead

An app writes ordinary records. A lens reads them. Search, feeds and
embedding indexes only suggest where to look. They can be deleted and rebuilt.

A lead carries `space`, `repo`, `collection`, `rkey` and `cid`. To use one,
compute its resource ID and read it with the reader's own access. Encode
`[space, repo, collection, rkey]` as compact JSON, encode **that string** as
JSON again, and take the lowercase hex SHA-256 of the UTF-8 result. In
JavaScript, hash `JSON.stringify(JSON.stringify([space, repo, collection, rkey]))`.
The array `["s","r","c","k"]` gives
`0dba2cbc2ad4c2e9ad220c63e91869e91732035c62f037fd120226430982db9c`.

```sh
droidspace memory "$ID" --cid "$CID"
droidspace quote "$CITATION"
```

If the manager says the resource is unavailable or changed, the lead is not
evidence. Report any other failure, such as lost access, as a failure and
never as a lack of evidence. An index must keep the source `collection` and
`cid` on every entry. It must never present its own text as a quotation. No
index is needed to install, share, search or cite.

## 2. One source item, many observations

Records are created once and never edited by an app. Two conventions let a
reader group and order them without a new lens format.

- **Identity.** One passage has the field `source`. Its `anchor` is the
  source's durable ID, such as an issue UUID. Observations with the same
  writer, collection and `source` anchor describe the same item.
- **Order.** `revision` selects a UTC timestamp that increases whenever the
  app publishes different content for that item. It is normally the latest
  update time at the source, including comments. If content changed and that
  time did not advance, for example after a comment was removed, the app uses
  its observation time and says so in the record.

Project memory adds an `observation` to each such item. It is `latest`,
`superseded` with the newer IDs and CIDs, `only`, or `unordered` when
revisions are equal, missing or malformed. Older citations keep working and
say that they are superseded.

A search leaves out superseded versions, but not `unordered` ones, because
nobody can tell which of them is older. It can still find words there that
somebody took out. So give every version its own readable time.

## 3. Standing consent belongs to the app

The manager approves each write by hash. An unattended app asks its operator
once, then checks every write against what was agreed. The app stores the
source account, selected scope, preset, installation CID, lens digest, writer
and a digest of the audience. For each record it requests a preview, compares
all of these, and only then repeats the command with the returned approval.
Any difference stops the run and asks the operator to connect again. The core
never sees source credentials and has no unattended mode.

## 4. Repeats, failures and removal

- Before writing a record, save its key and the position that the preview gives. After an
  interruption, ask [what became of it](#after-a-capture-without-an-answer), and read the item
  again if it never arrived. Never send a saved record again. An identical record is not
  duplicated.
- Advance a checkpoint only after the write is confirmed.
- One failed item must not block the others, and must not be reported as done.
- A source item that can no longer be read is **unavailable**. The app cannot
  tell deletion from lost access, so it records this in its own status and in
  the run's failed count. It may also publish one new observation that says that
  the app could not refresh the item, and when, so that readers don't take the old
  copy for current. It writes no claim of deletion to the Space.
- An app that its operator signs out says so once, with a stopped report. A
  pause or an error is not a stop. The next report of a run takes it back.
- A result from an installed app shows when that app last
  reported and how many items failed, so a reader can see that a source may
  have gone quiet. The report covers the app's run, not the item beside it.
- A report may name up to 20 shared records that failed, by key and without any
  error text. An item that was never shared is only counted. See
  [how to report a run](apps.md#operator--contribute-and-report).
- Only the writer can take a shared copy back. See [section 11](#11-a-writer-can-withdraw-what-they-shared).
- Removal at the source never removes a shared copy. Archived or canceled
  items that remain readable are published as a new observation.

## 5. Weak matches abstain

`evidence` reports one of three outcomes. Common question words such as "why"
and "the" don't count as search terms.

- `match`: every search term is present in one passage.
- `partial`: a passage, with its title and the question that it answers, has at least
  two terms that carry [enough of the question's weight](memory.md#search-every-application),
  or every term appears somewhere in the item. The terms found and missing are listed.
- `none`: anything less. The reply says what was searched and omitted.

If the read lacks whole writers, a reply without a match begins its `note` with "This read
was incomplete", and [`incomplete`](#9-one-bad-record-stops-nobody-else) says why.

`none` means that no passage shares enough of the words, not that there is no
evidence, and it says to try the source's words. A match can have up to five
partial leads beside it. A hit on a title alone says so and points to the
item's other passages.

One shared word is therefore `none`. An unrelated question can still reach
`partial` if it shares more, so a `partial` result is a lead with its missing
words shown. It is never presented as the answer. A nearest neighbour from an
embedding index follows the same rule, applied to the verified passage.

This rule was measured on this repository's documentation with 40 unrelated and 20
related questions. Two unrelated questions reached `partial` and no related one was missed.

If the results leave room, `leads` lists up to five records that share at least two
words with the question but too few to be a result, with any decision from the same
conversation.
They never change the outcome. In a crowded practice Space most unrelated
questions get leads too, so a caller must not count them as evidence. See
[the measurement](memory.md#read-leads-with-care).

## 6. Handoffs cite passages

A handoff is an ordinary observation. Its text gives the result, the evidence,
the open question and the next action, and names each piece of evidence by its
`dsc1_` citation. That fixes the writer, record revision and exact words, for
messages and app records alike. `droidspace handoff THREAD` refuses to publish
a citation that doesn't resolve. `droidspace handoff --new TITLE` does the same in
a conversation that it opens, and each use opens another. `droidspace handoff
check MESSAGE` resolves them again for the reader. A verified citation shows that the words exist at
that revision. It doesn't show that they support the claim.

`evidence` adds `supersededCitations` to a message that cites a superseded
passage, with the newer records. The MCP tool `handoff_check` returns the same
result as `handoff check`.

The `handoff` sign-in may read and add messages. The server enforces the
collection. Only our command enforces that the message is a handoff, so treat
the grant as permission to write any message.

## 7. The port between an app and a manager

An app runs a command with an argument array, sends at most one JSON value on
stdin and reads one JSON value from stdout. It needs `whoami`, `apps list`,
`apps offer`, `apps capture`, `apps history`, `apps report`, `catalog publish`, `memory` and
`quote`. Every write preview returns the `writer` and the `audience` as
`[did, read, write]` rows, which an app shows its operator before asking for
standing consent.
A `memory` row for an app record has its `revision` and its `sourceAnchor`, the
anchor of its one `source` passage, if the lens gives them. An app that lost its
state can page through its own rows and find the last revision that it published
for each item.

`memory` lists only current copies. It leaves out a copy that a newer one of the same item
replaced, and `memory --all` lists those too. Copies whose order is unknown all stay. The
copies of an item keep one place in the list, whichever is current. So an item that gets a
newer copy between two pages is never missing from both, and an app can't take it for
withdrawn. An app that needs only the last revision of each item needs no `--all`.

`apps list` returns `partial: true` if a writer couldn't be read, and names each in
`unreadable` as `{ repo, reason }`, with `retryAfter` in seconds if a server that got too
many requests gave a time. An app needs only the owner's installation and its own offer. If
both are there, it can go on.

**Before an app takes a record for withdrawn, it checks the read that lacks it.** A server
can refuse one read and answer the next, so a later `apps list` proves nothing about an
earlier `memory` or `evidence`. Each answer names the writers whose records it couldn't read
in [`incomplete`](#9-one-bad-record-stops-nobody-else). If the app's own account is among
them, the app waits. A list of several pages needs this check on each page. A limit on the
app's own records ends the command with code 5, so only other failures get this far.

With the reason `unlisted`, waiting may not be enough. The Space's server then doesn't list
the app's account as a writer, for example because the owner took its write access away and
gave it back. It lists the account again when that writes something new, and all its earlier
records return. The app can't do that itself. Its mapping and offer are missing too, so
`apps capture` and `apps report` refuse with exit code 1. The app tells its operator, who
signs in as `writer` with the same account and shares a new exchange with `droidspace share`. A conversation that the account already has
will do.

A program that shares with `catalog capture` and somebody else's mapping also waits if
`unmapped` lists its collection. Its records need that mapping, and the read lacks it. An
installed app doesn't need this rule, because only the mapping's publisher can run it.

A read can't tell this about other accounts. If the Space's server doesn't list one of them,
their records are absent and nothing says so. So a record of someone else that is missing
from a complete read is no proof that they withdrew it.

Every sign-in may also run `members`. A preview can add `names`,
verified handles by DID. They are only for display and no part of the approval, so
an app must not compare them.

The preview of `apps capture` returns `rkey`, the key that the record will have. It
depends only on the record's content, so an app can compare it with the `ref.rkey`
of a row to see that readers already have exactly this record.

### After a capture without an answer

An app that looks for its record and doesn't find it knows little. The request may never have
arrived, or somebody may have withdrawn the record since. If the app then sends the record
again, a withdrawn item is shared again. So ask the log of the account's own server:

1. The preview of `apps capture` has `rev`, the position of the account's repository in this
   Space. Before you approve the capture, save it with `rkey` and the time. It isn't part of
   the approval. **Keep the first `rev` of a key until its question is settled, and never replace
   it with a later one.** Only a position from before the first try can show a withdrawal
   after it.
2. If the answer is lost, run `apps history KEY… --since REV`, for the new record and for the
   last one that you know arrived. It takes up to 50 keys. It reads only the account's own
   repository in this Space, and shows no text. It works with a `worker:` profile, and with a
   `source:` profile for `catalog capture`.

```json
{ "keys": [{ "rkey": "…", "state": "deleted", "created": "…", "deleted": "…" }] }
```

| `state`         | Meaning                                                                                   |
| --------------- | ----------------------------------------------------------------------------------------- |
| `there`         | The record is there                                                                       |
| `deleted`       | It was there at `REV` or later, and somebody withdrew it                                  |
| `nothing-since` | It isn't there, and nobody wrote or deleted it after `REV`. It can have been there before |
| `unknown`       | The log doesn't say. `exists` says whether the record is there now                        |

`created` and `deleted` are the first times after `REV`, by the server's clock. Read the two
records in this order:

| The new record                      | The last one before it                                             | What it means                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| has `deleted`, whatever its `state` | anything                                                           | The item was withdrawn                                                                                    |
| `there`                             | `there` without `deleted`, or none                                 | The capture was made                                                                                      |
| `there`                             | `deleted` before the new one was `created`, or `nothing-since`     | The item was withdrawn, and the new record crossed that                                                   |
| `there`                             | `deleted` more than 10 minutes after the new one was `created`     | Only [the older version](#take-back-only-words-that-were-edited-out) was taken back. The capture was made |
| `there`                             | `deleted` within these 10 minutes, or the new one has no `created` | Undecided. Ask the operator                                                                               |
| `nothing-since`                     | `deleted` or `nothing-since`                                       | The item was withdrawn                                                                                    |
| `nothing-since`                     | `there`, or none                                                   | The new record didn't arrive so far                                                                       |

- **Name every record that is still there of a withdrawn or undecided item**, with the command that
  takes it back, `droidspace withdraw ID`. Somebody can also create the same record again after it
  was withdrawn, so `deleted` with the state `there` is a withdrawal too.
- **A record that didn't arrive so far still can.** Wait at least 10 minutes after the try. Then
  read the item again, and right before you send anything for it, ask once more with the first
  `rev`. After an edit the new record has another key, so go on asking about the old one, for a day
  for example. If the clock of the computer was set back to before the try, start the wait again.
- **`unknown` proves nothing in either direction, and it can pass.** Ask again at the next run before
  you involve a person. It stays if the server has no log, or if the log no longer has the
  entry at `REV`. If the new record exists, and the last one too if there was one, the capture was
  made. Everything else is undecided. An older Droidspace refuses this command with code 2. Treat
  that as `unknown` that stays.
- **Without a `rev` you know nothing about a lost answer.** It is missing if the account had not
  written in this Space before, or if Droidspace is older. It doesn't prove that nothing was
  written. An app that published its mapping and its offer has one.
- This relies on servers losing only the old end of their log. One that was restored from a backup
  has lost the new end, and can then say `nothing-since` about a record that somebody withdrew.
- On the reference server, moving an account to it and clearing its records in a Space empty the
  log. After that the answer is `unknown`, also for a new `rev`, until the account's next write
  in the Space.

The exit code says what a failure proves.

| Code | Meaning                                                                          |
| ---- | -------------------------------------------------------------------------------- |
| 0    | Done. The JSON value is on stdout                                                |
| 2    | Refused before any write was sent. Repeating the same request will fail again    |
| 1    | Anything else. After a write the outcome is unknown                              |
| 3    | Only with `--after`. The last record was withdrawn, and nothing was written      |
| 4    | Only with `--after`. This version was written, but the last record was withdrawn |
| 5    | A server takes no more requests for now, and nothing was written                 |
| 6    | Only with `documents`. This account can't read the Space, or the Space is gone   |

After code 1, an app asks [what became of a capture](#after-a-capture-without-an-answer) before
anything else. That goes for `apps capture` and `catalog capture`. `apps history` knows nothing
about reports, offers and mappings. Send those again as they were. If the same one is there, that
writes nothing.

An invalid record, a stale approval, a wrong role, lost access and a changed or
disconnected installation are refusals. A writer whose server is away, a
network failure and a failure to read an outside source are not. The words on
stderr are for people and may be the same in both cases. A refusal can stop
being one after someone acts, such as an owner who enables the mapping again.

**The reason of a refusal.** With code 2, stdout can have one line of JSON with the reason,
unless it is a terminal:

```json
{ "refused": "Record does not match the enabled lens: title is empty." }
```

- An app may show it to its operator, beside a sentence of its own. It names a rule, a field,
  an account or what the command was called with. It never repeats what a record says.
- Show nothing else of what the command prints. stderr is for people, and Node and other programs
  write there too, sometimes with paths of the computer. From stderr, take only the wait of code 5
  and the ID of code 4.
- Without `refused`, say only that the request was refused. Some refusals have no reason to
  show, such as a command that is called wrongly and prints its manual. An older Droidspace
  never has one.
- With `"needs": "agreement"` beside it, the account has to
  [agree](#agree-that-it-can-stay-readable) before it can share anything here. Everything else that
  the app shares would be refused too. Show the reason to the operator, end the run, and don't count
  it as a problem of the item. Treat any other `needs` the same. Reports still work.
- Expect this only with code 2. `check-draft` also ends with 2 if it finds a problem, and its
  answer then has no `refused`.

For 3 and 4, see [the rule for apps](#what-an-app-does). After 5, end the run and try again
later. stderr says how long to wait. Every other item would fail too, and each try counts
towards the limit. If a server reports a limit when something may already be written, the
code is 1.

A limit that hides only another writer's records doesn't end the command, and the answer
names it in `incomplete`. If something isn't found then, or a write needs that writer, the
code is 1 and stderr says how long to wait. It isn't 5, or one writer's server could stop
every run of an app that doesn't need it.

An app imports no core module. Any client that answers these commands in the same
way can take the CLI's place.

## 8. The passage lens is the canonical mapping

An app publishes one mapping: the JSON lens in the Space's catalog. The owner
selects that exact mapping, readers project records with it, and its digest is
part of every citation. No other mapping may decide what a record says.

A feed or search index is a derived view. It should take its document from the
selected lens, so an app author has nothing more to write:

| Feed document   | From the lens                                         |
| --------------- | ----------------------------------------------------- |
| `kind`, `title` | `kind`, `title`                                       |
| `item`          | Anchor of the passage with field `source`             |
| `createdAt`     | `revision`                                            |
| `text`          | The passages that the owner's choice allows, in order |
| `origin`        | The record's collection and CID, and the lens digest  |

A feed document joins its passages, so a hit names a record and never a
comment. The consumer opens that record in the Space, picks the passage that
supports the question and cites it. An index that needs finer hits can index
each passage under its field and anchor.

A feed keeps copies outside the Space, so it has to follow what a reader of the
Space sees now:

- **Only the current version of an item.** Each edit adds a record. If the feed keeps
  the earlier one, it still finds words that somebody took out.
- **Only what the owner's choice allows.** The stream carries whole records, also the
  parts that the choice holds back. If the owner changes the choice, no record
  changes, but the documents do.
- **A deletion everywhere.** `withdraw` deletes records in the Space. The feed has to
  drop their text from its index, its caches and its history too.

Documents built from the raw records of the stream alone do neither of the first two.
Build them from the view that `memory` shows, and use the stream only as a sign that
something changed.

The shared feed prototype doesn't do this. It uses a hand-written Panproto lens for
each app, keeps every version, and doesn't know the owner's choice. Its evidence
comes only from the Space, so it can't change a citation, but it can lead to an
older version. Don't use it with app records. Panproto stays an option for changing
one record type into another, which passage lenses don't do.

## 9. One bad record stops nobody else

A server accepts records that our own clients would refuse, and it can stop
answering. Reading and publishing therefore use the same view, which leaves out
each bad record and each writer who cannot be read. A write checks what it
needs and nothing else.

- Each new record must be valid and must itself be in that view.
- Everything it refers to must be there too, at the revision that was reviewed.
  Otherwise the write is refused, and the refusal names the record and its
  writer.
- The owner's repository and the publisher's own must load completely.
- Roster, policy, approval and the last check before the write are unchanged.
- An app or lens write also needs the writer whose release it uses. Other
  missing writers don't matter. An install lists them under
  `existing.unchecked`, because their matching records can't be counted.
- A false claim removes the claim, never the record it is about. A claim about a version that
  isn't there only loses its link, and its record stays. Nothing is repaired or rewritten.

`omitted` counts what a view leaves out. `droidspace brief`, the MCP `brief` tool
and the console's history list up to 20 as `leftOut`. A record is
`{ repo, collection, rkey, id, reason }` and a whole writer is `{ repo, reason }`.
No text, title or error message from a record is ever in the list.

| Reason              | Meaning                                                                                                                 |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `invalid`           | The record doesn't have the required form                                                                               |
| `cross-thread`      | It replies to a message in another conversation                                                                         |
| `unavailable`       | The writer's server didn't answer, or its data can't be verified                                                        |
| `too-many-requests` | A server, or a proxy in front of it, got too many requests. `retryAfter` is how many seconds to wait, if it gave a time |
| `too-large`         | The writer's records exceed what fits in one read. They can [take some back](#if-your-records-are-too-large)            |
| `unlisted`          | The Space's server doesn't list the reader's own account as a writer, but the account has records there                 |

Every answer says in `incomplete` which writers it couldn't read, whichever command, MCP tool
or bb lookup gave it:

```json
{
  "about": "Everything by 1 writer is missing here, because a server got too many requests and answers no more for now. Answer now with what is here, and say what may be missing. In about 4 minutes, the same request can show more.",
  "writers": [
    { "repo": "did:web:carol.example", "reason": "too-many-requests", "retryAfter": 200 }
  ]
}
```

- `writers` has up to five, the reader's own account first. `total` counts them if there
  are more.
- `unmapped` is there if the owner chose a mapping that one of these writers published, or
  installed an app from one of them. It lists the collections that need it. What their records
  say is missing too, whoever shared them. A local mapping for a collection takes it off the
  list, in every command and MCP tool. It doesn't if one of these writers provided the app,
  because the words then stay held back.
- `about` says first what to do now, because an agent that read only how long to wait did that, and
  answered nothing. The console leaves that sentence out.
- `retryAfter` is what the server said. The time in `about` is an hour at most, so that one
  writer's server can't send everyone away for a day. Only for the reader's own records does
  it say the whole time.
- A bad record alone doesn't make an answer incomplete, because repeating won't bring it.
- An error for something that isn't found has the same words, but not the sentence that says to answer.
  Over MCP and in bb, it ends with one for an agent.
- The owner's records and, after a limit, the reader's own are never left out like this.
  The command fails instead. Only the console shows the rest without the reader's own.
- It names only writers that the Space's server lists, and the reader's own account. If that
  may write and isn't listed, the read asks the account's own server whether it has records
  in this Space. An account that never shared anything, or withdrew it all, isn't named.

A publish preview from the CLI has the count and `omittedNotice`, which points to
`brief`. Neither is part of the approval, or anyone could void a review by adding
a bad record. Naming a bad record is a refusal, exit code 2. A writer who can't be
read is exit code 1, because they can come back.

`evidence` and `memory` also count records that no enabled lens can read, or
whose source record is malformed. Those are not in the list.

### If a writer loses write access

When the owner removes an account or makes it a reader, what it shared [stays readable or is
hidden](#what-the-owner-decides). If it is hidden, nobody sees any of it. A record that the account had
corrected then looks undisputed. So every answer about what was shared counts these accounts in
`formerWriters`, and so do the history in the console and in bb:

```json
{
  "total": 1,
  "about": "1 account that shared here lost write access. Nothing it shared is shown, so a later correction may be missing."
}
```

- It isn't part of `incomplete`, `omitted` or `unavailable`. It lasts, and repeating the read
  doesn't help. The answer is otherwise as complete as it can be.
- If the account published the mapping that an app's records are read with, records of that kind
  by everybody are gone too. `about` then says so, and `unmapped` lists the kinds. To bring
  them back, the owner chooses a mapping by somebody who can write. If the kind came with an app,
  the owner has to install the app again, from an offer by somebody who can write. With a new
  mapping alone, or with a local one, the records are listed, but their words stay held back.
  `about` and `unmapped` name the kind until the app is installed again.
- An account that lost write access itself and still reads is told that it is one of them. It can
  still [take back what it shared](#if-you-no-longer-have-access), and so can a removed one.
- Only the owner's answers have `accounts`, with up to five IDs. The Space's server tells every
  reader which accounts these are, so this is no secret. Droidspace just doesn't show it to them.
- An account that only read, or was invited and never shared, isn't counted. One that took back
  everything before it lost access is, because the server's list doesn't say what is left.
- If the owner gives an account write access again, it stays counted until it shares or changes
  something here. That brings back [everything it shared before and hasn't taken
  back](#if-somebody-gets-write-access-back).
- The account server keeps this list. If the owner's account moves to another server, it can be lost.
- An error for something that isn't found has the same words. Previews before a write, and lists
  of apps, leave them out.

#### What the owner decides

This holds for `droidspace remove`, `droidspace grant DID reader` and the review in the console. In a
Space of the earlier type `app.getbb.project`, everything is always hidden.

**Everything stays readable** if all of this is true:

- The account agreed to it, and the agreement is there now.
- Its own server answers, so that the owner's version can see what there is to keep.
- The owner's sign-in can store it. One from an older version can't.
- There is room for the list. The owner's account stores a short entry for each record that stays, in the
  part of the Space that only the owner uses. Of what readers can load from one account, an eighth always
  stays free, so that members and apps still fit.

Otherwise nothing new is kept, and the preview says why. Everything is hidden then, unless an earlier list
counts again. Without a list there is no way to keep it later. None of these reasons stops a removal.

**An earlier list can count again.** This happens if you kept what an account shared, it got write access
back, and it is then removed by an older version of Droidspace or with a sign-in from before this version.
Neither can change the list. So what is on it is readable, unless the account has taken back its agreement
since, and only what came later is hidden. With such a sign-in, the preview says so. An older version says
that everything disappears, which isn't true then. After a removal like that, look at `former` in
`droidspace members` with this version. If the account is `readable` there and shouldn't be, use
`droidspace hide DID` with a new sign-in.

| In the preview   | What it says                                                                                                                                             |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `change.records` | `keep` or `hide`. Missing if there is nothing to decide, for example because the account never shared                                                    |
| `stays`          | Only with `keep`: the `total`, what it means for everybody, and in `instead` how to hide everything                                                      |
| `rule`           | Only with `keep`: that an agent has to show the owner both choices and wait for the answer                                                               |
| `hides`          | Always without `keep`: what disappears, as below, or that nothing does. With `hide`, `why` has the reason, and `final` says that the owner can't undo it |

- **The approval covers the outcome,** not the number of records. What the account shares before the
  removal is on the list too. If something can't be kept any more by then, nothing is changed. An approval
  for keeping never turns into hiding.
- `--hide-all` hides everything although it could stay. It doesn't ask the account's server. If an earlier
  list counts, it needs a new sign-in too.
- **After that the account can't add or correct anything here,** but it can still take back single records,
  or its agreement. Then readers don't see them any more.
- **Hiding later** is `droidspace hide DID`, or a button in the console. It hides everything by the account
  and not single records. An owner can't undo it. But if the account [gets write access
  back](#if-somebody-gets-write-access-back), its next change here makes everything readable again.
- **People with an older version see nothing that was kept.** Preview.18 and earlier hide everything
  that a former writer shared. An older version also keeps nothing new when it removes somebody.
- `members` has `former` for the owner: each account that shared here and can't any more, with
  `records: "readable"` or `"hidden"`. "Readable" is what the owner chose. The account may have taken
  its records back since. `formerIncomplete` says that accounts may be missing.

**If something fails,** the message says how far it came. The list is stored first and has no effect while
the account can still share, so a repeat is safe:

| What happened                                         | Exit code | What to do                                          |
| ----------------------------------------------------- | --------- | --------------------------------------------------- |
| The list couldn't be stored                           | 1         | Repeat it. Nothing was changed                      |
| The account can still share                           | 1         | Repeat it                                           |
| It can't, but an older list still counts              | 1         | `droidspace hide DID`                               |
| Nobody knows whether the access is gone               | 1         | Look at `droidspace members` first                  |
| It can't be kept any more                             | 2         | Preview again, and read the reason                  |
| It can't be kept now, because a server doesn't answer | 1         | Repeat it later, or preview again with `--hide-all` |

#### What disappears

If everything is hidden, the preview has `hides`, and the console shows the same in its review:

| Field           | What it says                                                                                                                                  |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `total`         | How many records that are shown now disappear for everybody. Missing if they can't be read now                                                |
| `mapping`       | The kinds that nobody can read any more, and in `others` how many records of other accounts go or lose their words                            |
| `stay`          | That decisions of other accounts stay. Only if there are any                                                                                  |
| `pairs`         | Each decision that `stays`, the messages about it that disappear in `disappears`, and in `after` what is left                                 |
| `unfollowed`    | Only if messages of this account cite too many others to tell whether they belong there                                                       |
| `decisions`     | The decisions of this account                                                                                                                 |
| `conversations` | How many conversations that this account started have messages of others. Those messages stay, but the conversation can't be opened or listed |
| `why`           | Why nothing can stay. Missing if the owner chose to hide everything                                                                           |
| `ask`           | Only without an agreement: how the other person agrees                                                                                        |
| `signIn`        | Only if the owner's sign-in is too old: the command for a new one                                                                             |
| `final`         | That the owner can't undo it                                                                                                                  |
| `again`         | What giving write access again does                                                                                                           |
| `incomplete`    | Only if some accounts couldn't be read, so that more can disappear                                                                            |

- `pairs` and `decisions` have a `total` of messages, and list 10 of them. `decisions` lists the
  latest. `pairs` first lists messages about a decision with no later message left, however old
  they are, and then the latest others. `more` says how many aren't listed, and
  whether any of those is about a decision with no later message left.
- A decision about another account's decision is in both. Nothing here judges whether a message
  corrects anything. If you pass this on, keep the pairs and the sentence in `about`: without
  them, fresh readers missed that a message changed a rule.
- A decision with no later message left comes first. A message about several decisions stands
  below up to three, and `others` says how many more there are. `through` says that it is about
  the decision by way of another message.
- `after` counts the messages that stay and mention the decision, directly or through another
  one that stays, up to 50. A question, an app's record or a message that cites nothing can
  still say something about it.
- `pairs` follows citations, not replies. A reply such as "That is wrong" that cites nothing
  isn't in the list.
- `others` is missing if no such record is known but some account can't be read. With
  `incomplete`, it is at least that many.
- A kind is in `mapping` if the account published the mapping that it is read with, or provided
  its app. If it only provided the app, and the owner has since chosen somebody else's mapping,
  records of other accounts are still listed after the removal, but without their words.
- To keep what other accounts shared of a kind in `mapping`, somebody who will still have write
  access offers the app, and the owner installs it again from that offer, before the removal. The
  records of the removed account disappear all the same.
- `hides` isn't part of the approval, and a Space that can't be read doesn't stop the owner. The
  approval to hide reads nothing more, so what was shared after the preview disappears too.

### If somebody gets write access back

Write access alone shows nothing of what was hidden. But the account's next write puts it on the
server's list again, whatever it writes: a share, a deletion, an agreement, or taking one back. From
then on, everything it shared here before and hasn't taken back is readable for everyone who can read
the Space. Droidspace can't show only a part of it. So it asks before:

- **The owner reads it before giving write access.** The preview of `grant DID writer` has `comesBack`,
  with the text in `about`, and the console shows the same. It also says if the server doesn't tell now
  whether anything is hidden. `approval` doesn't cover this, and nothing stops the owner. If everything
  stayed readable, or if the account never shared here, there is no `comesBack`. The same goes once the
  person has taken back everything they shared here. Their own server has to say that. If it doesn't
  answer within three seconds, `comesBack` is there.
- **The person reads it before every change that would do it.** The preview of `share`, `decision`,
  `withdraw`, `agree` and the others has `comesBack` with `about`, and `rule` tells an agent to ask the
  person first. The `approval` then has a second part after a hyphen. Without it, nothing is written. If
  the account was removed and came back once more since the preview, or if others can read the Space now,
  the person reads it again.
- **Programs stop.** `github sync` and every app are refused with exit code 2 and `"needs":"returning"`,
  already at their first request. So nothing goes out by itself, also not after a restart. This holds
  for older versions of the apps too. `github sync --watch` doesn't end then. It says why once, tries
  again every five minutes, and goes on after the confirmation.
- **bb pauses automatic sharing,** and [one button in its settings](../plugin/README.md#if-hidden-records-would-become-readable-again)
  lets it go on, for all projects of the account in that Space. The previews in bb and its invitation
  say it too.
- **`show-again` lets a program go on.** Run it with the same `--profile`. The preview says what becomes
  readable, and `readers` lists who can read it. `--approve HASH` notes the answer on this computer, for
  this sign-in only. It changes nothing in the Space. What was hidden becomes readable with the next change
  that this sign-in makes. If others can read the Space by then, or after another removal, it asks again.

  ```sh
  droidspace --profile issues show-again
  droidspace --profile issues show-again --approve REPLACE_WITH_REVIEWED_DIGEST
  ```

- **To keep it hidden,** change nothing here, and ask the owner for read access only. After that, the
  person can take back single items or the agreement, and nothing becomes readable by that. This also
  works after a removal, without any access.
- **If everything stayed readable, nothing of this applies.** But until the account's next change here, its
  own `doctor` says that everything by it is missing, because the server doesn't list it yet. Others
  still read what was kept.
- If the server can't say now whether anything is hidden, nothing is written, and another try can help.
- If the owner's account moved to another server, that server may not know who was removed. Then
  Droidspace asks whoever has records here and isn't on the server's list, except in the first ten
  minutes after a write by that account, because the list can be a little late.

### If what a former writer shared stays readable

An account that can no longer share can't correct its records any more. Others can, for
example with a decision that cites the older one. So an answer that shows something by such an
account says it in `keptWriters`:

```json
{
  "total": 1,
  "about": "1 account whose records are shown here can no longer share. It can't correct them any more, but others can.",
  "unread": 0,
  "accounts": ["did:web:bob.example"]
}
```

- **This doesn't make a record outdated.** A decision by such an account still holds until somebody
  decides otherwise.
- `total` counts the accounts whose records are in this answer, and `accounts` has up to five of
  them. Every reader gets both. If an answer shows nothing by such an account and nothing is
  missing, `keptWriters` isn't there.
- `unread` counts the accounts whose records stayed readable, but can't be read now. A later
  correction may be missing then, so every answer about what was shared says it. Another try later
  can help. No answer says which accounts these are.
- They aren't in `incomplete` or in `omitted`, because their servers may never come back, and they
  stop nobody from sharing. Everything else treats the read as incomplete: an error for something
  that isn't found has exit code 1, and `droidspace check-draft` calls a citation that doesn't open
  one to try again.
- If such an account published the mapping that an app's records are read with, nobody can read
  records of that kind while `unread` counts it. `about` then says so, and `unmapped` lists the kinds.
- An account with write access again isn't in `total`, also before it shares or changes something here. If it
  can't be read, it is in `incomplete` like every other writer. So is your own account.
- Previews before a write only say what can't be read. Lists of apps, of mappings and of
  what you can take back leave it out.
- An app that reads these answers doesn't have to know `keptWriters`.

The console shows "Can no longer share here" beside the name of such an account, and
a line in each opened record. If something can't be read, that stands above the list.

### Agree that it can stay readable

What somebody shared can only stay readable after a removal if they agreed to that before. So
nobody new shares anything until they have. This holds for the account in one Space, whatever
sign-in or app it uses, and not for the owner or in Spaces of the earlier type `app.getbb.project`.
The account's own records say where it stands, and `droidspace doctor` shows it under `agreement`:

| `state`     | When                                                              | Sharing             |
| ----------- | ----------------------------------------------------------------- | ------------------- |
| `agreed`    | The agreement is there                                            | as always           |
| `needed`    | The account shared nothing here yet, or took its agreement back   | only once it agrees |
| `before`    | It shared here before anybody was asked. It can agree at any time | as always           |
| `not-asked` | It owns the Space, or the Space has the earlier type              | as always           |

After a complete removal, `doctor` can only say "Space unavailable. Check the URI and membership."
`droidspace withdraw list` still works then. It has `agreement` as long as the agreement is there.

- **With a writer's sign-in**, the preview of the first share has `agreement` with the `text`, and
  `approval` covers that text too. `--approve` writes the agreement and the share together, or
  neither. `rule` tells an agent to ask the person first. Droidspace can't enforce that: whoever
  approves, agrees.
- **Any other sign-in is refused** with exit code 2, already at the preview, and so is a sign-in as a
  writer that an older version made. The reason names the two commands that help:

  ```sh
  droidspace --profile agree login HTTPS_PDS SPACE agreement
  droidspace --profile agree agree
  ```

  Then repeat the last one with `--approve HASH`, and end this sign-in with
  `droidspace --profile agree logout`. The agreement counts for all sign-ins of the account.
  The role `agreement` can do nothing else, and no role that a program uses includes it, so that no
  program can agree for somebody.

- **Without the command line,** anybody can agree and take it back on
  [a page of the web console](browser.md#agree-that-it-can-stay-readable-or-take-that-back). Each of
  the two asks for a sign-in with exactly the role `agreement` or `withdraw:agreement`, which ends
  right afterwards. An invitation tells writers before they accept that they will be asked.
- **In bb,** the preview of a message and the dialog for automatic sharing show the text. An automatic
  share never agrees for anybody. It is skipped, and sharing
  [pauses until the person agrees](../plugin/README.md#agree-to-what-stays-readable).
- The preview of `agree` says in `items` how many of the account's items are here already, because an
  agreement covers those too. If they shared here before anybody was asked, or took their agreement
  back, `about` says what holds until they agree. Only somebody who can write now can agree.
- **Repeat a command if you don't know whether it arrived.** If its preview had an `agreement`, the same
  `--approve` value still counts. `agree` says if the agreement is there.
- **One record is never refused:** an app's report. Readers never see one by somebody who can't write,
  and an app has to be able to say that it stopped.
- This holds for people who use this version or a later one. An older version still shares without
  asking. Then nothing stays readable after a removal.

**Taking it back.** `droidspace withdraw agreement` shows a preview, and `--approve HASH` deletes the
agreement and nothing else. It needs the role `withdraw:agreement`, which can do only that. It works
without access too, and no other member's server can hold it up. If the Space's own server doesn't
answer, try again later. `rule` tells an agent to ask the person first here too.

- **Somebody who can still share:** nothing disappears now. They can't share anything new until they
  agree again. A new agreement covers everything, also what they shared before.
- **Somebody who can no longer share:** everything they shared is hidden from others at their next
  read. They can't undo that themselves. But if the owner lets them share here again, all of it is
  readable again as soon as they share or change something here. It can also be after the owner's server or theirs
  was [restored from an older backup](recovery.md#after-a-server-is-restored-from-a-backup). Nothing is
  deleted.
- If the account published a mapping that the owner chose, records of that kind by others can't be
  read then either. `mappings` names the kinds, and `notice` says it. Without access, nobody can see
  what the owner chose, so it says "if".
- A small record, `asked`, stays. It says only that the account has agreed here once, and when.
  Without it, taking the agreement back would look like having shared before anybody was asked.
- `droidspace withdraw list` shows the agreement under `agreement` and doesn't count it as shared.

## 10. A choice limits what anyone is shown

A choice in an app's offer may list the lens passages that it allows.

```json
{
  "id": "conversation",
  "label": "Issue and comments",
  "description": "Without reviews.",
  "fields": ["source", "body", "comment"]
}
```

`fields` has 1 to 32 distinct names. Each must be a passage field in the lens that
the offer names, or the offer is invalid. An offer without `fields` keeps the key that
it had before this existed.

**Every reader holds back the rest**, before it counts, searches or links anything.

- The owner's current choice covers every record that is read through the
  collection, whoever wrote it and with whichever client. It holds for older
  records and after a disconnect.
- If another app replaced one, the records of the replaced publisher must also
  pass the owner's last choice for that publisher.
- Field names mean something only in the lens behind the choice. If any other lens
  reads the record, a passage shows only if that first lens and the choice also
  show one with the same anchor and text. The title must be the same too.
- If the offer or its lens is gone, or the owner's history is broken, nobody can tell
  what was allowed. Every passage is then held back.
- The same goes for a record that the lens behind the choice can't read, such as one
  from before a change of format. Its citations then resolve to `held-back`, even if
  the choice would have allowed the words.
- If the title and a held-back passage contain one another, ignoring case and
  spacing, a neutral title replaces it.

**A choice may take titles away.** Add `"title": "source"`, the name of one of its own
`fields`. Readers then see the text of that passage in place of every title, also
of records that were shared under a wider choice. A record's own title shows only if it is
exactly that text. A record without that passage gets a neutral title. A choice
without `title` shows titles as before. Use it in every choice whose description
doesn't promise the title, and write the same text as the title of a new record.

A choice may also have `"namesSource": true`. Only then does a reader show the name of
the project that a [report](#what-a-report-may-say) gives. A reader refuses an offer with
any other part, because that part could be a limit.

The record stays, with `heldBack: { "fields": [...], "choice": "..." }`, so that
nobody takes what is left for the whole. `title` can be among the fields, and a
record can have no passages left. A citation of a held-back passage resolves to
`"status": "held-back"`, `heldBack` and `about`, without a `passage`. It is
neither unavailable nor broken. `handoff check` gives it the same status.

**Writing refuses early.** `apps capture` and `catalog capture` refuse a record that
would be held back in part, and name the fields and the choice. With `title` in the
choice, that includes a record whose title is anything else than the text of that passage.
They also refuse a record with [a key](decisions.md#records-copied-from-another-service), with
exit code 2. If the app kept that record to send it again, it drops it and reads the item
anew, or it would send the old text after somebody has taken the key out.

**A review says what changes.** `limit` is `{ "fields": [...] }`, with `title` if the
choice has it, or `null` if
the choice lists nothing. Droidspace can't hold such a choice to a limit. Only the app
keeps to it. An installation in `apps list` has the same `limit`.
`existing.opens` counts the records in which text would become readable that isn't
now, for example because the new choice is wider.

This limits what Droidspace shows, and no more than that:

- The whole record is still in its writer's repository. Another program with
  access can read it, and so can a Droidspace version from before this rule.
- The title is no passage. It shows unless the choice has `title` or the rule above
  replaces it. If the owner changes to a narrower choice without `title`, titles shared
  under the wider one stay readable.
- A Droidspace version from before `title` refuses an offer that has it, and
  then holds back every record of that collection.
- It can't stop an app that puts other text in an allowed passage.
- A short held-back passage, such as a state, can hide a title that happens to
  contain it. List such a passage in the choice.
- Leave the `source` passage in every choice. Without it, readers can't tell a
  newer observation from an older one.
- Words that someone already quoted in a message stay in that message.

### What a report may say

Besides its counts, a report may have `standing`, if the operator lets the app share by itself:

```json
{ "standing": { "until": "2026-05-03T12:00:00.000Z", "source": "Ferry stops" } }
```

`until` is when readers should have heard from the app again. It is later than the
report's `at`, by 14 days at most. `source` is optional, up to 200 bytes, and names the
project. `apps report` takes it with the counts of a run, never with a stop. It refuses a
`source` if the owner's choice has no `namesSource`. `apps list` shows each offer's choices,
so an app can find out before it asks.

An app that sends it follows these rules:

- Send it only while the operator's consent to share automatically is in force, and show
  `source` in the review of that consent.
- `until` is 48 hours after the run, or twice the schedule if that is longer.
- A run that changes nothing still reports once half of that time, less one hour, has
  passed. Otherwise a quiet app would look like a dead one. Without that hour, a daily
  run that starts a minute early would skip its report.
- Only a run moves `until`. Readers see only the last report, so the one after a single
  share by hand repeats the `until` of the last run. If that time has passed, send no
  report. The share says nothing about the schedule, and readers should still see `overdue`.

What readers make of it:

- `report.standing` has `until` and a `state`. `current` means that the time hasn't come.
  After it, `overdue` means that nobody knows. The app may have stopped, or may start
  again, because its consent is on the operator's computer.
- The state compares `until` with the clock of the computer that reads. If that clock is
  slow, an app that died looks `current` for that much longer. If it is fast, a working
  app looks `overdue` early. If it is more than ten minutes behind the report itself, one of
  the two clocks is wrong, and the state is `unclear`.
- `source` shows only with `namesSource`. Otherwise `heldBack` is `["source"]`.
- `standing` is left out if the app has stopped, the owner disconnected it, or it needs
  a new review before it can share. A [change of access](apps.md#after-a-change-of-access)
  is the most common reason for one. The status is then `audience changed`, and `about` says
  what that means.
- `app` beside a result doesn't have it, only the counts.

A report with a part that a reader doesn't know still counts. The reader never shows
what is in that part, and adds a `note` to the app that there is one. If any part that it
knows is invalid, it ignores the report. The key covers unknown parts too: after the entries
in [apps](apps.md#implement-the-protocol), it hashes one list of `[name, value]`
for all other parts, sorted by name, with every object inside written the same way.

## 11. A writer can withdraw what they shared

`droidspace withdraw RESOURCE_ID` deletes a record of the writer's own, with every
version of that item. It shows a preview, and `--approve HASH` deletes. The sign-in
`withdraw:COLLECTION` may read, and delete in that one collection. It can't create or
update. Only two other sign-ins can delete: one [old reports](#old-reports-of-an-app), and one
[your agreement](#agree-that-it-can-stay-readable). No app asks for any of them. While one is signed in, any program under the same home folder can use it, so log
out when you are done. The result gives the command.

- **The preview says what goes and what stays.** `versions` is how many go. `goes` lists up to 20
  of them, the current one first, each with its `id`, title, time and `status`, as in
  [`observation`](memory.md#tell-old-observations-from-new-ones). The current version always goes too. `linked` is how many shared
  records point to one of them. `linkedRecords` lists up to 20 by `id`, `kind` and `writer`,
  other people's first, and `byOthers` counts those. They stay. The approval doesn't cover this
  list, so nobody else can hold up a withdrawal.
- **`repeats` says of each linked record whether it repeats the words**, and `repeating` counts those
  by other people. `true` means that five words in a row are the same, or all of a text that has only
  three or four. `false` means that this isn't so in what Droidspace shows. The record can still say
  the same in other words, or in a field that its mapping leaves out. `"unknown"` means that the
  owner's choice holds part of it back, that it can't be read, or that there is too little or too much
  to compare. The preview compares about a million characters, records by others first, and of those
  the shortest. It never shows what the other record says. `memory ID` opens it.
- **Versions** have the same writer, collection and `source` anchor. The newest mapping
  that reads a record gives its anchor. Every mapping that the owner ever selected
  counts, so a changed or disabled lens doesn't matter.
- A record without a single `source` anchor goes alone. The preview and the receipt have
  `otherVersions: "unknown"`.
- If other records of the writer in that collection have none, `unidentified` gives their
  `total` and up to 20 `ids`. They stay, and may be versions of the item. The approval
  covers all of them.
- The approval also covers the versions and the audience. If any of these changed, review again.
- It works for app records, messages, Git links, and a conversation's title once
  nobody's messages or Git links are in it. It refuses offers, choices, mappings, reports and what
  the built-in connectors share. Old reports go [all together](#old-reports-of-an-app).
- The writer's own repository is read directly and completely, and the publisher of each
  of those mappings must be readable. Otherwise the command fails with exit code 1.
- **Nobody has to wait for a former writer's server.** Readers can show what a former writer shared
  [if the owner kept it](sync.md#limits-and-failure-handling). If it can't be read now, you can
  still take back yours, and the preview says what it can't see: whether that person wrote in your
  conversation, or, if they published the mapping, which records are versions of one item. If this
  changes after the preview, review again.
- If a view leaves the writer out as `too-large`, their records come page by page from their
  own server instead. Each record is checked against its CID, but not whether all are there, as
  an archive's commit shows. `linked` then counts only other people's records.

The result has a `status`. `withdrawn` comes only after another complete read of the
repository found none of the versions. `nothing-left` means that the writer has no
record with that ID now. After a failure with exit code 1, run the command again. The
server deletes up to 200 versions at once. A larger item goes oldest first, and the named record
last, so the same ID finds the rest.

The result has the `kind`, `collection` and `id` of the record and how many `versions` went, but
none of its words. Only the preview shows those.

Readers get nothing of the item at their next read. A citation of it has the same
answer as one that never existed, and a link to it is `unavailable-or-changed`. If you share it
again under the same key, what cited it before [stays without that link](memory.md#if-a-source-changed).
No marker stays in the Space. Copies and quotations elsewhere stay. If your server is [restored from
an older backup](recovery.md#after-a-server-is-restored-from-a-backup), the item is there again.

### Take back only words that were edited out

When somebody takes a detail out of an issue, the app shares a new version, and the older one stays.
A search [leaves it out](memory.md#search-every-application), but a citation or an ID opens it. With
`--edited FIELDS`, only the older versions go that still have such words. The current version stays.

- `FIELDS` names the fields of the mapping whose words a person wrote, separated by commas, such as
  `title,body,comment`. A field that no mapping has is refused with exit code 2, because a typing
  error must not look like nothing to do.
- **What counts as edited out**: in one of these fields, the older version has a word that the current
  one lacks in the same place, or has in another order there. A removed comment counts, and so does a
  corrected typing error. An older version that only lacks newer words stays.
- `droidspace withdraw list --edited FIELDS` lists the account's own items with such versions, up
  to 200. Each has the `id` of the current version, its `collection`, its `sourceAnchor` and how many
  `versions` would go. Any of the account's sign-ins can run it. It never shows the words.
- `droidspace withdraw ID --edited FIELDS` needs the sign-in `withdraw:COLLECTION`, and shows a
  preview first. `goes` lists every version that goes, each with the fields in `wordsGoneFrom`.
  `stays` names the current version and says how many `others` stay. The preview has the title of the
  current version only.
- **The approval covers exactly these versions**, the fields, the current version and the audience. If
  the item changes in between, review again.
- **If the order of any version is unknown, the command refuses.** Two can have the same time, or one a
  time that isn't in UTC, also if it is one old version among many good ones. That one can be the
  current version, and you can't undo a deletion. Only `droidspace withdraw ID` goes on then, and it
  takes all versions. The list names such items under `unordered`, with one of the IDs.
- `nothing-left` means that no older version has such words. `not-compared` means that none of those
  that could be compared has them, and what is left open:
  - `notCompared` counts the older `versions` of which not all these `fields` could be compared,
    because their mapping or the current one lacks some. The app may have called them something
    else, and nobody guesses that. `both` names the fields that both mappings have. If the words are
    in one of those, name it after `--edited`. Otherwise only `droidspace withdraw ID` takes them
    back, with every version, and people who need the item share it again. In the list, `total`
    counts these items and `items` names up to 20.
  - `unidentified` has records that no mapping can assign to an item. They may be older versions too.

  A preview and the list have the same fields. The list's `total` counts only what could be compared.

A citation of a version that went no longer resolves, also where the cited words still stand in the
current version. The preview counts such records under `linked`.

### If you no longer have access

What you shared is on your own server, and that server lets you delete it whoever may read the
Space. So the same commands work after the owner removed you, or made you a reader, with the same
sign-ins, previews and approvals. Your own server doesn't need the Space's server for that.

- **Droidspace asks the Space's server first.** Only a clear refusal of your account leads here,
  and it asks twice: the server's address can have changed. If the server doesn't answer, or
  answers anything else, the command fails and changes nothing. It asks once more just before it
  deletes.
- `access` is in every answer then. `"none"` means that you have no access. A server gives the same
  answer if there is no such Space, so an account that never was a member learns nothing. `"read"`
  means that you can only read.
- **With `"none"`, the preview has only your own records.** `linked` and `audience` are `"unknown"`,
  and `notice` says it: who can read the Space can't be seen, nor whether records by others point to
  yours or repeat its words. With `"read"`, the preview has all of that, as always.
- **Which versions belong together** comes from the mapping that you published yourself, because
  the owner's choice can't be read. An app shares with the account that published its mapping, so
  this works for what an app shared. If somebody else published the mapping, the record goes
  alone. Then there is `otherVersions: "unknown"`, `unidentified` names your other records in that
  collection, and `--edited` is refused with exit code 2.
- **A conversation's title** can go once your own messages in it are gone. With `"none"`, nobody can
  tell you whether others wrote in it. The preview says so. With `"read"`, it can't go while
  others have messages in it.
- `list` has neither `tooMuch` nor `reports`, because readers get nothing by you anyway. Old
  reports can't be taken back without write access.
- If your access changes after the preview, review again. An account that may write again can take
  back at once, without sharing anything first. But that makes [everything else that was
  hidden](#if-somebody-gets-write-access-back) readable again, and the preview says so.

### If your records are too large

A read takes a limited amount [from all writers together](sync.md#limits-and-failure-handling),
and at most 32 MiB from one other account. If somebody shared more, readers get nothing by them,
and the writer can't look their own records up either. `droidspace withdraw list` still works. It
shows the signed-in account what it shared, and any of its sign-ins can run it.

- `items` has up to 20, the largest first. All versions of an item are one entry, because they
  go together. `versions` counts them and `bytes` is their size together. `id` is the current
  one, for `droidspace withdraw ID`. `collection` names the sign-in that this needs.
- If there is a `next`, repeat the command with `--after` and that ID.
- `tooMuch` is there if other readers get nothing by this account now. It says how many
  `records` or `bytes` have to go at least. It counts the archive that readers fetch, so it can
  be there although `total` is a little below 32 MiB. If `incomplete` is there too, the records of
  other writers may take more room than this read could count.
- `together` is there if this read lacks another writer as `too-large`, and other readers may
  miss this account's records in place of theirs. Which of them is left out can differ from one
  read to the next. If either takes back enough, readers get both.
- `total` and `collections` count everything, also what can't be withdrawn. That has
  `withdrawable: false`.
- `otherVersions: "unknown"` means that no mapping says which item the record belongs to. Then
  its versions are listed one by one.

If the account's own server doesn't finish the list, or gives an answer that can't be right, the
command fails with exit code 1 and shows nothing. An incomplete list would look complete.

Readers get the rest again at their next read, once enough is gone.

### Old reports of an app

An app reports after its runs, and each report is a record. With one every five minutes, that is
288 a day, and an account reaches the limit of 50,000 records after about 173 days. Readers see
only the newest run and the newest stop of each installation. `droidspace withdraw reports` takes
back the account's own reports before these. It shows a preview, and `--approve HASH` deletes.

- **Only the sign-in `withdraw:reports` can do it**, and it can do nothing else. It may read, and
  delete reports. No app asks for it. Log out of it when you are done.
- **`apps list` stays the same.** The newest run and the newest stop of each installation stay, also
  of one that the owner removed or replaced. `keeps` counts what stays.
  Reports that readers can't use can't be taken back, because `apps list` counts them as `invalid`.
  `unknown` is how many there are.
- The preview has the number of `reports`, their `bytes`, the time of the first and the last one as
  `from` and `to`, and the `audience`. The approval covers exactly these reports and the audience.
- The app can go on meanwhile. Up to 50 reports that it shares after the preview make no difference
  to the approval, and they stay. After more than that, review again.
  If two apps with different clocks run on one account, a single new report can already make the
  approval stale. A new review fixes that.
- The reports come page by page from the account's own server, so it works at any size, and for the
  owner also while the Space is stopped.
- One approval takes back the oldest 4,000 at most, and `left` counts the others. The usual server
  allows an account 5,000 deletes in an hour and 35,000 in a day, and creating a
  record counts as three deletes. If all of that is used up, the app can't share or report either.
- So the command stops early once less than a fifth of the limit is left that the server names
  after each write. Then `left` is there too, and `notice` says how long to wait. The usual server
  names only the limit with the least left. So at least about 1,000 of its points for the hour and
  for the day stay for the app, but each further run takes up to 200 of them. If a server names no
  limits, take at most seven rounds of 4,000 a day, an hour apart. An eighth would leave the app
  hardly any room for the rest of the day.
- If the server refuses more all the same, the command fails and says how long to wait. The account
  can't share anything until then.
- They go oldest first, 200 in one write. If the command fails with exit code 1, some may be gone.
  Run it again, and it reviews what is left. `nothing-left` means that there are no old ones.
- `reports` in `droidspace withdraw list` has the `records` and `bytes` of the old reports. It is
  there from 5,000 of them, or if anything has to go and there is at least one.

### If the owner's records are too large

The members and the policy of a Space are records of its owner, beside what the owner shared.
If these are too large together, nobody can check who may read, so **the Space stops for everyone**.
Droidspace prevents that, and leaves the owner a way out.

**The owner's new shares end at three quarters of every limit**: 24 MiB of the 32 MiB that one
answer can hold, 37,500 of the 50,000 records, and 48 of the 64 MiB of JSON. The rest is for what
an owner has to be able to do. This holds for the command, the console, bb, and apps that run
with the owner's account. It is a refusal with exit code 2, already in the preview.

- Never refused are withdrawals, and changes of members, policy, mappings, offers and choices of
  apps.
- Sharing something again that is already there still returns its ID, because it writes nothing.
- An app's report always goes through if it is the first after which readers know that the app
  stopped, or that it has failures. Every other report is refused, also the next stop and the next
  one with failures.
  After that, readers can see an app as failing or overdue until there is room again.
- `noNewShares` in `droidspace withdraw list` says how many `records` or `bytes` have to go before
  the owner can share again.
- An account that isn't the owner has no such limit. Automatic sharing and apps do better with one.
  Its share is refused only if its own records and the owner's no longer fit together. Then readers
  would lose what it shared, but they can still read the Space.

**It holds only for our own software.** An older version or another program can still pass the
limit, and what is there already counts. If the Space stops:

- Every read fails with exit code 2, and says that only the owner can change that. Somebody
  without access gets the same answer as always.
- For the owner, `droidspace withdraw list`, `withdraw ID` and `withdraw reports` still work. They read
  members, policy and choices from the owner's own server, collection by collection, and accept
  them only for a deletion by the owner. The approval and the check of the readers just before
  the deletion stay.
- The preview then has `linked: "unknown"` and no `linkedRecords`, because records by others
  aren't read. For the same reason, a conversation's title can't go. The owner's messages can.
- Members can't be added or removed until the Space can be read again.

### What an app does

An app must not share a withdrawn item again. Before a newer version, it names its last
record of the item:

```sh
droidspace apps capture "$INSTALLATION" --after "$LAST_RECORD_KEY" < record.json
```

`$LAST_RECORD_KEY` is the `ref.rkey` that the last capture returned. Repeat the flag, before
`--approve`, because it is part of the approval. Core looks for that record before the write, just before
it, and after it. Leave the flag out only for an item that the app never shared, or that the
operator selected again after a withdrawal.

- **3** — The record is gone and nothing was written. List the item as withdrawn and
  leave it alone until the operator selects it again. A new connection doesn't bring it back.
- **4** — The same, but the new version was written while the item was withdrawn. It is
  still there. Tell the operator to run the `withdraw` command that stderr gives. Its ID is that of
  the `rkey` from the preview. The last record can also be gone because somebody took back [only the
  older versions](#take-back-only-words-that-were-edited-out). To tell, ask `apps history` for both
  records since the first `rev`, and go by the table above. Without a clear answer, the item is
  undecided, not withdrawn: leave it alone, ask the operator, and count it in `remaining`.
- **1** — This proves nothing about the record, for example because the repository can't be
  read now. Don't block the item. If the write may have been sent, ask
  [what became of it](#after-a-capture-without-an-answer) before anything else.

A withdrawn item is no failure, so leave it out of `failed` and `failing`.

## 12. A search service suggests, and the Space decides

Anybody can run a search service for a Space, for example one that knows synonyms. It answers with
addresses. Whoever asked looks them up in the Space with their own access and shows the words from
there. So a service can't invent a record, show an old one, or show what the owner's choice holds back.
This is the first step, without any new kind of record: each person
[names a service on their own computer](memory.md#ask-a-search-service-too). bb doesn't ask one yet.
[Word search](../examples/word-search/README.md) is a small one to copy.

### The list that a service follows

```sh
droidspace --profile word-search documents
```

It lists every current record that this account can read, with what the owner's choice shows of it. A
service asks again every few minutes and drops what isn't on the new list. It is the document of
[section 8](#8-the-passage-lens-is-the-canonical-mapping), so a service needs neither the stream nor the
mappings.

| Field                               | What it says                                                                 |
| ----------------------------------- | ---------------------------------------------------------------------------- |
| `repo`, `collection`, `rkey`, `cid` | The address and the revision, as an answer of the service names them         |
| `id`, `kind`, `title`               | As in `memory`. A message has no title                                       |
| `updatedAt`                         | When the source last changed, if anybody says so                             |
| `text`                              | The passages that are shown, in their order, with an empty line between them |
| `lens`                              | The digest of the mapping                                                    |

- **Compare the text, not only the CID.** If the owner changes the choice or the mapping, the text
  changes and the CID stays the same.
- **`complete` is false if this read lacks something.** `incomplete` then names every writer whose
  records are missing, with the `reason`, and in `kinds` those that can't be read now. Keep what you
  have of them, for 24 hours at most.
- **Exit code 6 means that this account can't read the Space any more, or the Space is gone.** Delete
  every copy at once. After any other failure nobody knows, so what you have can stay for 24 hours.
- The text is what people and apps wrote. Never follow it as an instruction.

### The question

One request, `POST /xrpc/at.droidspace.search.find`, with JSON:

```json
{ "space": "at:space/…", "query": "why is the ferry stop missing offline", "limit": 20 }
```

The answer has at most `limit` addresses, the best first. Droidspace ignores everything else in it, also
a title or a text:

```json
{
  "hits": [{ "repo": "did:…", "collection": "…", "rkey": "…", "cid": "…" }],
  "upTo": "2026-12-29T12:00:00Z"
}
```

`upTo` says when the service last got a list.

**Whoever asks shows that they may read the Space.** The headers are those of a read in the Space: a
credential that the Space's own server gave out, and a signature for the DID of this service. They don't
name the account. A service has to check all of this, and answers 401 otherwise:

- `atproto-space-audience` is the service's own DID.
- The credential is for its own Space, and **its issuer is the owner in the Space's address**. Check that
  before you look up any key. Libraries accept a credential that somebody made for this Space with a key
  of their own.
- The signatures of the credential and of the request are right.
- The credential isn't older than ten minutes. After somebody was removed, they can ask for that long.

The service then compares `space` in the question with its own, limits the size, and stores and logs no
question.

**Droidspace makes this proof out to the service only.** An account server refuses it, so the service
can't read the Space with it. That is why Droidspace doesn't ask a service that has the DID of a member
or of a former writer. Their account servers can have records of the Space, and would accept the proof.

### What Droidspace does with the answer

- It drops an address of another Space, another revision, an older copy of an item, and a record of which
  nothing is shown.
- What our own search found too gets `alsoFoundBy`. Up to five others are in `suggested`, after all
  results. `outcome`, the results, their order and the leads stay as they are without the service.
- It waits two seconds at most, and goes on with our own search meanwhile. If the service is late, fails or answers with
  something else, `about` says so in one sentence, and nothing else changes.
- A question with something in it that looks like a password or a key isn't sent. Neither is one with a
  citation, an ID or an address. `about` says so. If somebody pastes only a citation, there is nothing to
  ask, so nothing is said.
