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

## 3. Standing consent belongs to the app

The manager approves each write by hash. An unattended app asks its operator
once, then checks every write against what was agreed. The app stores the
source account, selected scope, preset, installation CID, lens digest, writer
and a digest of the audience. For each record it requests a preview, compares
all of these, and only then repeats the command with the returned approval.
Any difference stops the run and asks the operator to connect again. The core
never sees source credentials and has no unattended mode.

## 4. Repeats, failures and removal

- Save the exact pending record before writing it. After an interruption send
  the same record again. An identical record is not duplicated.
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
- `partial`: at least two terms, and at least half of them, are in an item's
  title and one of its passages, or every term appears somewhere in the item.
  The terms found and missing are listed.
- `none`: anything less. The reply says what was searched and omitted.

`none` means that no passage shares enough of the words, not that there is no
evidence, and it says to try the source's words. A match can have up to five
partial leads beside it. A hit on a title alone says so and points to the
item's other passages.

One shared word is therefore `none`. An unrelated question can still reach
`partial` if it shares more, so a `partial` result is a lead with its missing
words shown. It is never presented as the answer. A nearest neighbour from an
embedding index follows the same rule, applied to the verified passage.

This rule was measured on this repository's documentation with 20 unrelated
and 10 related questions. One unrelated question reached `partial` and no
related question was missed. Counting terms anywhere in an item let 3 to 5
unrelated questions through. Requiring more than half missed 2 related ones.

When nothing matches, `leads` lists up to five records that share at least two
words with the question, with any reply and decision from the same conversation.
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
`apps offer`, `apps capture`, `apps report`, `catalog publish`, `memory` and
`quote`. Every write preview returns the `writer` and the `audience` as
`[did, read, write]` rows, which an app shows its operator before asking for
standing consent.
A `memory` row for an app record has its `revision` and its `sourceAnchor`, the
anchor of its one `source` passage, if the lens gives them. An app that lost its
state can page through its own rows and find the last revision that it published
for each item.

`apps list` returns `partial: true` if a writer couldn't be read, and names each in
`unreadable` as `{ repo, reason }`. An app needs only the owner's installation and
its own offer. If both are there, it can go on.

Every sign-in may also run `members`. A preview can add `names`,
verified handles by DID. They are only for display and no part of the approval, so
an app must not compare them.

The preview of `apps capture` returns `rkey`, the key that the record will have. It
depends only on the record's content, so an app can compare it with the `ref.rkey`
of a row to see that readers already have exactly this record.

The exit code says what a failure proves.

| Code | Meaning                                                                            |
| ---- | ---------------------------------------------------------------------------------- |
| 0    | Done. The JSON value is on stdout                                                  |
| 2    | Refused before any write was sent. Repeating the same request will fail again      |
| 1    | Anything else. After a write the outcome is unknown, so send the same record again |
| 3    | Only with `--after`. The last record was withdrawn, and nothing was written        |
| 4    | Only with `--after`. This version was written, but the last record was withdrawn   |

An invalid record, a stale approval, a wrong role, lost access and a changed or
disconnected installation are refusals. A writer whose server is away, a
network failure and a failure to read an outside source are not. The words on
stderr are for people and may be the same in both cases. A refusal can stop
being one after someone acts, such as an owner who enables the mapping again.

For 3 and 4, see [the rule for apps](#what-an-app-does).

An app imports no core module. Any client that answers these commands in the same
way can take the CLI's place.

## 8. The passage lens is the canonical mapping

An app publishes one mapping: the JSON lens in the Space's catalog. The owner
selects that exact mapping, readers project records with it, and its digest is
part of every citation. No other mapping may decide what a record says.

A feed or search index is a derived view. It should take its document from the
selected lens, so an app author has nothing more to write:

| Feed document   | From the lens                                        |
| --------------- | ---------------------------------------------------- |
| `kind`, `title` | `kind`, `title`                                      |
| `item`          | Anchor of the passage with field `source`            |
| `createdAt`     | `revision`                                           |
| `text`          | The passage texts, in order                          |
| `origin`        | The record's collection and CID, and the lens digest |

A feed document joins its passages, so a hit names a record and never a
comment. The consumer opens that record in the Space, picks the passage that
supports the question and cites it. An index that needs finer hits can index
each passage under its field and anchor.

The shared feed prototype still uses a hand-written Panproto lens for each app.
Until it derives them, those lenses can drift from the canonical mapping. That
affects which leads it finds. It can't change a citation, because the prototype
takes evidence only from the Space. Panproto stays an option for changing one
record type into another, which passage lenses don't do.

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
- A false claim removes the claim, never the record it is about. Nothing is
  repaired or rewritten.

`omitted` counts what a view leaves out. `droidspace brief`, the MCP `brief` tool
and the console's history list up to 20 as `leftOut`. A record is
`{ repo, collection, rkey, id, reason }` and a whole writer is `{ repo, reason }`.
No text, title or error message from a record is ever in the list.

| Reason         | Meaning                                                          |
| -------------- | ---------------------------------------------------------------- |
| `invalid`      | The record doesn't have the required form                        |
| `revision`     | It names a revision that its target doesn't have                 |
| `cross-thread` | It replies to a message in another conversation                  |
| `unavailable`  | The writer's server didn't answer, or its data can't be verified |
| `too-large`    | The writer's records exceed what fits in one read                |

A publish preview from the CLI has the count and `omittedNotice`, which points to
`brief`. Neither is part of the approval, or anyone could void a review by adding
a bad record. Naming a bad record is a refusal, exit code 2. A writer who can't be
read is exit code 1, because they can come back.

`evidence` and `memory` also count records that no enabled lens can read, or
whose source record is malformed. Those are not in the list.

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
  a new review before it can share.
- `app` beside a result doesn't have it, only the counts.

A report with a part that a reader doesn't know still counts. The reader never shows
what is in that part, and adds a `note` to the app that there is one. If any part that it
knows is invalid, it ignores the report. The key covers unknown parts too: after the entries
in [apps](apps.md#adapt-the-reference-implementation), it hashes one list of `[name, value]`
for all other parts, sorted by name, with every object inside written the same way.

## 11. A writer can withdraw what they shared

`droidspace withdraw RESOURCE_ID` deletes a record of the writer's own, with every
version of that item. It shows a preview, and `--approve HASH` deletes. The sign-in
`withdraw:COLLECTION` may read, and delete in that one collection. It can't create or
update. No other sign-in can delete, so an unattended app can't.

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
  the built-in connectors share.
- The writer's own repository is read directly and completely, and the publisher of each
  of those mappings must be readable. Otherwise the command fails with exit code 1.

The result has a `status`. `withdrawn` comes only after another complete read of the
repository found none of the versions. `nothing-left` means that the writer has no
record with that ID now. After a failure with exit code 1, run the command again. The
server deletes up to 200 versions at once. A larger item goes oldest first, and the named record
last, so the same ID finds the rest.

Readers get nothing of the item at their next read. A citation of it has the same
answer as one that never existed, and a link to it is `unavailable-or-changed`. No marker stays in
the Space. Copies and quotations elsewhere stay.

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
  the `rkey` from the preview.
- **1** — This proves nothing about the record, for example because the repository can't be
  read now. Don't block the item. Send the same request again later.

A withdrawn item is no failure, so leave it out of `failed` and `failing`.
