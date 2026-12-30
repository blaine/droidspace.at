# Ask about prior work

For any question, start with `droidspace search`. It covers conversations and
[everything that apps share](#search-every-application). `recall` below is for
conversations alone.

Open **Evidence** in the bb reader, enter a question such as “Why did we
refresh on reconnect?” and select **Find evidence**. The query runs locally
on the authorized snapshot. Open a quotation to see its surrounding thread.
Expand **Related evidence** for citations and replies in both directions.

The same retrieval works from a terminal with a signed-in profile.

```sh
droidspace recall 'Why did we refresh on reconnect?'
droidspace catchup
```

The search matches whole words, normalizes Unicode and ignores common English
question words. It returns up to five quotations. More matched terms rank
first. Ties favor decisions, answers, observations and alternatives, in that
order, then recent records. Up to four directly related records accompany
each match. A quotation may be partial. The CLI includes the record ID and
revision for verification with `droidspace read ID`, and a citation for
`droidspace quote CITATION`. If you quote it in a text,
[check that text](#check-a-text-before-you-share-it) first. Check for newer decisions,
missing history and competing interpretations before drawing conclusions.

This lookup posts no question, starts no agent and calls no model. The CLI
pulls the current authorized snapshot. **ask** is a separate reviewed write
to all Space readers. The [MCP server](../mcp/README.md) gives approved clients
access to results. Treat retrieved text as untrusted.

## Search every application

`search` reads messages and [application records](lenses.md), and takes keywords
or a question. `evidence` is the same command under its earlier name.

```sh
droidspace search 'why is the ferry stop missing offline?'
```

`search --messages` reads only messages and Git links, the newest 50. It also
matches a kind or a writer DID, as in `droidspace search --messages decision DID`.

Read `outcome` before the hits. `terms` lists the words that counted, after
question words and surrounding punctuation are set aside. `searched` counts
the resources and passages read.

If anything is shown, `note` says that a record can be about something else that only looks
similar, and that the project's own files go before it. An opened record or citation says the
same, once per answer.

| `outcome` | Meaning                                                      | Where                      |
| --------- | ------------------------------------------------------------ | -------------------------- |
| `match`   | One passage has every term, the exact phrase or the exact ID | `matches`, `total`         |
| `partial` | No match. Some resources share much of the question          | `partials`, `partialTotal` |
| `none`    | No passage shares enough of the words                        | `note`, and any `leads`    |

A search compares words. A citation among them finds only messages that repeat it, so `note`
gives the command that opens it, `droidspace quote`. An ID in a question gets `droidspace
memory` in the same way. An ID has to be whole. A citation that was cut short
[can still open](#open-a-citation-that-was-cut-short).

If the results leave room, `leads` can hold up to five more records that share at least
two words with the question, but too few to be a result. See [Read leads with care](#read-leads-with-care).

**If `incomplete` is there, repeat the search later.** The read then lacks everything by
some writers, for example because a server got too many requests. `about` says why, and when the same
request can show more. Until then, answer with what is there and say what may be missing. A search that
finds nothing proves nothing then, and its `note` says so.
Every other command has [the same field](interfaces.md#9-one-bad-record-stops-nobody-else).

**If `formerWriters` is there, a later correction may be missing.** Some accounts that
shared here lost write access, and nothing they shared is shown. Repeating the search doesn't
help. [What it counts](interfaces.md#if-a-writer-loses-write-access).

**If `keptWriters` is there, an account that shared here no longer can.** What this answer shows
by it is as good as before. Only the account can't correct it any more, but others can. If it
says that something can't be read now, a later correction may be missing, and another try later
can help. [Both cases](interfaces.md#if-what-a-former-writer-shared-stays-readable).

`none` doesn't mean that there is no evidence. The source may use other words, so
try those. A search for `ignored` does not find “ignore”, for example.

For a partial hit, these count as one text: a passage, the title of its record or
conversation, and for a reply the question that it answers. Somebody who asks the same
again often repeats the question and not the answer. Each word weighs more the fewer
records have it. The text needs a part of the question's weight:

| Words that it shares | Part that it needs |
| -------------------- | ------------------ |
| 2                    | 37%                |
| 3                    | 30%                |
| 4 or more            | 25%                |

Words scattered over other passages do not add up, because common words in a long thread
would then answer an unrelated question. The exception is a record that has every term.

Each partial hit quotes the passage with the most terms and lists `found`
there, `missing`, and `elsewhere`, with the field, anchor and citation of another
passage that has the term. It says which words are missing because it may not be an
answer. Read the resource before relying on it. `matches` and `total` never include
partial hits.

If a partial hit or a lead is a reply, `question` has the words and the citation of what it
answers, and in `replies` the number of replies if there are others. A reply is a
result if it has a word that neither the question nor the title of the conversation has, or
two words itself and not both are in the question. One reply stands for the rest: an answer
or a decision before other messages, then the latest. Likewise, one message stands for all that
share words only through the title of their conversation. So open the conversation before you
say that nobody answered.

A `match` can have up to five `partials` beside it, for resources without a full
match.

A handoff often repeats a question and ranks above its own evidence. If a record
that it cites also shares the words but didn't fit, the hit has `citedMatches`:
up to five of those records, each with the citation, the cited words and their
author. Each record is listed once, with the first message that cites it.

The words can be in a question only. If somebody replied and that reply isn't among the
results, the hit has `replies`: `total` counts all replies, and `items` has the latest one
that you don't see yet, with its words and its citation. `decision` is the latest decision that cites one
of those replies. It is a reply, not a judgment
that the question is settled.

`matches` and `partials` together hold up to 10 hits, best first. `showing` says
how many there are in all and how to see the others. An agent's display often
keeps only the start of a long result, so the first 2,000 characters hold the
outcome, the totals, `showing`, and the citation and words of the best record.
`recall` does the same with its five quotations.

A hit that is not a message can belong to one, such as an issue that a decision
cites. `contexts` gives that message with the `sources` that point to it. If the
message is already among the results, only its `id`, `messageId` and `sources`
are there.

A title often repeats the question without answering it. If a hit's words are
only in the title, or also in the passage that names the source, the hit has
`titleOnly`. A partial hit has it if no other passage has as many of the words.
`others` lists up to five of the remaining passages, each with its field, anchor,
citation, author and first words. Those with the most words in common come first,
then the longest. Read them for the answer. `total` counts all of them.

A [superseded](#tell-old-observations-from-new-ones) observation is never a result or a lead,
because somebody may have taken its words out on purpose. That holds in the console too.

- Its ID or a citation still opens it, and it says that it is superseded.
- **Nothing else shows its old words.** A record or a commit can link to it, and a decision can cite
  it. Then the link and the citation stay, under the title that the newest one has, with only
  those passages that the newest one still has. The account and the times of a passage are those of
  the older version. A name comes from the newest one, and only if it names the same account, so it
  can be missing. So can `itemActor`, if the two versions name different ones. The same goes for a
  list with `--all`, for the items that an app names in a report, and for the console. `handoff check`
  still counts such a citation as `verified`. If the newest one no longer has the cited words, `about`
  says so and `text` is missing.
- `total` in the newest one's `observation` says how many copies there are. Opening the newest one
  names the others, and `droidspace memory --all` lists them.
- **An item that the app could not refresh is found only by its notice**, for example by its key. The
  app can't tell a deleted item from one that it lost access to. The notice names the older copies.
- **Copies in an unknown order are all found.** If two have the same time, or one has no time that
  can be read, nobody can tell which one is older. So a search can still find words there that
  somebody took out. [How the order is found](#tell-old-observations-from-new-ones).
- **Nothing is removed.** To do that, the writer
  [withdraws the item](interfaces.md#11-a-writer-can-withdraw-what-they-shared).

### Read leads with care

A long question has words that no record repeats, so it rarely matches. `leads`
lists what to read if the results don't answer it, and `found` the words that each one
shares.

- Each conversation and each item of an app gives one lead, the best record in it.
  If one of its records is among the results shown, it gives none.
- Rare words count for more, and endings such as s, ed and ing are ignored.
- `question` is what a reply answers. `decisions` holds up to two decisions or rejected
  alternatives from the same conversation. Read them as well as the lead, because the
  answer is often there.

**A lead only compares words, and doesn't change `outcome`.** An unrelated question gets leads too. Unless one of them answers the
question, treat it as unanswered.

`node scripts/measure-leads.mjs` shows how that works out in 411 invented records,
with questions by someone who had not seen this code. Of 28 long questions, 21 showed
the answer among the first five results or leads. All 28 unrelated questions stayed at `none`, and
19 of them got leads. Of 12 questions whose answer is missing, 2 reached `partial` with a record on
the same subject. Four questions that used other words for the same thing got nothing.

Plain keywords match any part of a word, so `sync` finds `githubSync`. Once
the query contains a question word, terms match whole words and the endings
s, es, ed and ing. There are no synonyms and only English question words are
set aside. A query of question words alone matches as an exact phrase. The
web reader applies the same rule, and also searches names, IDs and actors.

For partial hits and leads, `running` also finds “run”. A full match doesn't allow that.
`node scripts/measure-search.mjs` measures it with this documentation as the records. Of 40
unrelated questions, 2 reached `partial`. All 20 related ones got a result, and of the 10
that used another form of the right word, 8 got one from the right file.

## Ask a search service too

Our search compares words and knows no synonyms. A search service can suggest records that it doesn't
find. Somebody has to run one for your Space, such as [this small example](../examples/word-search/README.md).
Droidspace asks none unless you name one on your own computer.

**Whoever runs the service can read your questions in this Space.** That includes what your agents ask
over MCP. With each question they get a proof that you may read here. It doesn't name your account and is
another one each time, but they see the network address that asks. Droidspace doesn't send a question that
has a citation, an ID, an address or something like a password in it. A filter can miss secrets, so don't
put any into a question.

To name one, write a file:

```json
{
  "version": 1,
  "space": "at:space/did:web:owner.example.org/at.droidspace.project/example",
  "service": "did:web:search.example.org",
  "url": "https://search.example.org",
  "name": "Team search"
}
```

```sh
export DROIDSPACE_SEARCH="$HOME/.droidspace/search.json"
droidspace search 'why is the ferry stop missing offline?'
```

For the MCP server, set `DROIDSPACE_SEARCH` in its configuration. bb doesn't ask a service yet.

- `suggested` stands after our own results and never changes them. It has up to five records, with the
  words from the Space and a citation that you can use like any other. The service only gives addresses.
- **Nobody checked whether they answer the question.** Read them as you read [leads](#read-leads-with-care).
- `alsoFoundBy` stands at a result that the service names too.
- If the service is late or fails, `about` says so, and your own results stay as they are.
- To stop, unset `DROIDSPACE_SEARCH`. For another Space than the one in the file, nothing is asked.
  If an answer says nothing about the service at all, check whether the file names the right Space.

[What a service gets and has to check](interfaces.md#12-a-search-service-suggests-and-the-space-decides).

## List every record of one kind

A search ranks passages, so it can miss some issues when you ask for all of them. For an
overview, list the kind:

```sh
droidspace memory --kind issue
```

Over MCP, use `memory` with `kind`. The name can be a whole kind, such as `trackerIssue`, or words
of it, such as `issue` or `issues`. Our own kind for a conversation is `thread`, and `conversations`
lists it too, unless an app has a kind of that name. If nothing fits, the command fails and names
the kinds that exist, each with its number of current records. An empty list therefore always means
that the kind exists and has no current record.

- `total` counts the current records of that kind, and `states` how many are in each state.
  It names the 20 most common ones, and `otherStates` says how many it leaves out.
- Each item has `title`, `state`, `citation` and `id`. A page has up to 100 items, sorted by
  title. If there are more, repeat with `--after` and the value of `next`.
- `state` is only what the app's mapping calls `state`. It is `null` if a record has none, and
  missing if the mapping names none. `withoutState` then says so. Nothing guesses it from other
  words.
- `superseded` counts older copies. `--all` lists them too, without a `state`, and `states` doesn't
  count them. Open one by its ID to see what its state was.
- `incomplete` and `omitted` say what this read lacks. `formerWriters` says that records are
  hidden because an account lost write access, and repeating the read doesn't help.
  `keptWriters` says whether records of such an account can't be read now. The source can
  also have records that nobody shared here.

## Open several records at once

A search result has the exact words and their citation. That is enough to answer and to
cite. Open the record only in these cases:

- The words are cut off, so `clipped` is true.
- Only the title matched, so the hit has `titleOnly`.
- You need what is around the words, or what links to the record.

**Every command reads the whole Space, however little it shows.** Servers limit requests,
often for everyone behind one network address. So open several records with one command:

```sh
droidspace memory "$FIRST" "$SECOND" "$THIRD"
```

- It takes up to 20 different IDs, and asks the servers for no more than one ID does.
- `items` has the records in the order you gave. Each is as it opens alone, with its own
  `linked` and `citedBy`.
- `missing` lists the IDs that could not be opened, and the others still open. If none
  opens, the command fails as it does for one ID.
- `--all` and `--after` are only for the list.
- The answer can be long, so send it to a file if your display cuts it off.
- With one ID, the answer has `item` as before. `--cid` works with one ID only.

Over MCP, `resource` takes up to 10 as `ids`, because its answer goes to the model as it is.
It then always answers with `items`, also for one ID.

### Open several citations at once

`quote` works the same way, for whoever has to read what a text relies on:

```sh
droidspace quote "$FIRST" "$SECOND" "$THIRD"
```

Each of the `items` has the exact words in `passage`, with their writer, and the `resource`
that they come from. `missing` lists the `citations` that could not be opened. Over MCP,
`quote` takes up to 10 as `citations`.

To find the wrong quotations and citations in a text, use
[`check-draft`](#check-a-text-before-you-share-it). It also needs one command for all of
them, but doesn't show the words.

### Open a citation that was cut short

Agents shorten citations, although every answer asks for the whole one. A reader can open one with at least
8 characters after `dsc1_`, also with an ellipsis and its end, such as `dsc1_0123abcd…` or
`dsc1_0123abcd…89ef`. This works with `quote`, `open`, `memory` and `conversation`, over MCP and in bb.

- **It opens only if exactly one citation here fits.** That counts everything that a whole citation can
  open: also what an owner holds back, and what an earlier mapping read. If several fit, none opens.
- `corrected` then has the whole citation for the one that you gave. Cite only that.
- **Check that these are the words you mean.** If the record that was meant is gone, another one can fit.
  Any writer can make a citation that starts like another.
- If the read lacks everything by some writers, a cut citation opens nothing, because one of theirs could
  fit too. The error says so, and that you can try again. A whole one opens as usual.
- `dsc1_` before the ID of a record is no citation. For a record with one passage, such as a message, it
  opens, and `corrected` has the right one. For others, `memory` opens the record, and each passage has its own.

The console can't see all of that, so its search box lists what fits, and you choose. An older version stands
there under the title that the newest one has.

**What you publish needs whole citations.** A decision or a handoff with a cut one is refused, and the refusal
names the one that fits. One of which only the end is left, such as `dsc1_…89abcdef`, is refused too, and opens nothing. The `observation` command and the form in bb refuse one as well, but don't look for the one
that fits. A question, an answer or a shared conversation may quote a cut citation. Commands that change something,
such as `withdraw`, and `--after` in a search also need whole ones.

### See what a mapping leaves out

An app's mapping decides which parts of its records readers see. What it leaves out is the same for
each record, so an opened record doesn't repeat it. `leavesOut` says that something is missing.
For the list, open the `digest` in the record's `lens` like an ID:

```sh
droidspace memory "$DIGEST"
```

The answer has `mapping`, with the list in `losses`. `resource` over MCP and `droidspace_open` in bb take
the digest too. Two kinds of records still list their own `losses`: what a built-in connector
copied, and words that only an earlier mapping reads.

The mappings of the whole Space are in `catalog`, which `droidspace memory` without an ID and
`droidspace catalog list` have.

**Over MCP and in bb, an opened record of an app is shorter still**, because it goes to the model
as it is. The command shows everything.

- `ref` has only the `cid`. The ID already stands for the rest.
- `lens` has a `publisher` only if it isn't the account in `sharedBy`.
- `anchor` is what the app calls a passage. It is there if it leads to another passage, such as from a
  name to its writer. Otherwise, open the citation to see it.

## Tell old observations from new ones

An app adds a record each time its source item changes, so one issue can
have several. Records that share a writer, collection and `source` anchor
describe one item. `evidence`, `memory`, `quote` and the web reader add an
`observation` to each of them.

| `status`     | Meaning                                                                                       |
| ------------ | --------------------------------------------------------------------------------------------- |
| `only`       | No other observation of this item is visible                                                  |
| `latest`     | The newest of `total`. `unordered` counts any that could be newer but have no usable revision |
| `superseded` | `newer` gives the `id`, `cid` and `revision` of the newest one                                |
| `unordered`  | The order is unknown. `reason` is `tie`, `missing` or `malformed`                             |

Order comes from `revision`, which must be a UTC time such as
`2026-01-02T00:00:00Z`. If the newest ones tie, none is chosen and `newer`
lists up to five of them. Open one with `droidspace memory ID --cid CID`.

`droidspace memory` lists each record's `revision` and `sourceAnchor`, so the
last revision of every item can be found without opening the records. It leaves out
superseded copies, and `superseded` says how many. Copies in an unknown order all stay.
`droidspace memory --all` lists every copy. When you open a record, `observation.older`
names the copies before it, the latest first and up to 20. If there are more, `olderTotal`
says how many, and `memory --all` lists them.

A record without exactly one `source` passage has no `observation`. Another
writer's record of the same item never supersedes this one. A search
[leaves superseded records out](#search-every-application). Their citations still
resolve. The order rests on what the writer reported, not on proof that the source has not
changed since.
For a record from an installed app, `app` gives that app's status and
[last reported run](apps.md#operator--contribute-and-report), which can show that
a source has gone quiet. The status `audience changed` means that someone got or lost access
after the owner approved the app. The record is as good as before, but the app shares nothing
new until the [owner reviews it again](apps.md#after-a-change-of-access).

## Say who wrote a passage

`sharedBy` is the account that shared a record, the same as `ref.repo`. For a
decision or a question, that is also who made it. For a shared exchange or an app's
record it is only who shared it, not necessarily who said or wrote it. `evidence` and `quote`
give a passage's `authorId` if the source names one. Otherwise `author` says that
none is recorded.

If the owner allowed names, two more fields can stand beside `authorId`:

- `authorName` is the name that the app gives for this writer.
- `authorLabel` is a label that another app gave its own text at the source, such as "Release bot".
  It can also be a person's name.

**Nobody checked either of them.** Two people can have the same name, so tell writers apart
by `authorId`. A long name or label ends in "…" here. A search for words leaves both out,
because a name would match everything that its owner wrote. `memory ID` lists them among
the passages.

`itemActor` is who the record names for the whole item, such as the person who
opened a pull request. **They didn't necessarily write the quoted words**, which
can be a reviewer's. It comes from the `actor` of the [mapping](lenses.md#write-a-lens).
An app author can record more passage authors with `authorId` there.

A message has a `speaker` instead, `user` or `assistant`. **That is a role, not a person.**
This holds for a decision or an observation as much as for a shared exchange, so `author`
says "Not recorded" on every message. Name nobody as its speaker, unless the text itself does.

## Say when a passage was written

`revision` is the time of a whole record, so it can't tell which comment came first. Two
fields beside the words can:

- `createdAt` is when a message or passage was written.
- `updatedAt` is when the passage last changed at its source. The change can be something
  other than its words.

They come from the source or the writer, and nobody checked them. If an app gives only one,
you see only that one. `memory ID` lists the comments of a record in the order in which they
were written, or in the order of their last change if the app doesn't say when that was. An
edited comment then stands further down.

## Know when a record isn't all shown

The Space owner chooses what an app shares. If that choice lists the parts that
it allows, Droidspace holds back the others, and the record says so:

```json
{ "heldBack": { "fields": ["review"], "choice": "conversation" } }
```

Don't conclude from such a record that nobody reviewed the change. A citation of a
held-back passage gives `"status": "held-back"` in `quote` and `handoff check`. The
citation is good, but its words aren't shown. Only the owner can change
the choice. The [rules and their limits](interfaces.md#10-a-choice-limits-what-anyone-is-shown)
say what this doesn't cover.

## See what was said about a message later

A decision can be contradicted by a message in another thread. Droidspace
can't judge that, but it shows which messages cite this one. `evidence`,
`memory`, `quote` and `handoff check` add `followups` to a message.

```json
{ "total": 1, "items": [{ "id": "…", "cid": "…", "kind": "observation" }] }
```

Decisions, alternatives, observations and answers count if they cite the
exact current revision and you can read them. A handoff is an observation, so
it counts too. `items` holds up to five, latest first. The order uses
`createdAt`, which is each writer's own claim. A message without `followups`
has none that you can read.

`search` shows what the latest three say, so that nobody takes a bare ID for a detail:

```json
{
  "text": "Reversed: the battery drained overnight.",
  "clipped": false,
  "createdAt": "2026-01-02T00:00:00.000Z",
  "author": "Not recorded. speaker is only a role.",
  "citation": "dsc1_…",
  "id": "…",
  "cid": "…",
  "kind": "observation"
}
```

A message is shown whole if it fits. What stands beside one result shares 1,300 characters,
which is enough for a usual decision. The latest message has them first, then a reply and the
decision about it, then the other messages. Those beside all results share 3,900. Of a text that
doesn't fit, you see up to 160 characters, `clipped` is `true` and the text itself ends with
`… [cut off: open it before you rely on this]`, because the rest can say the opposite. This
note isn't part of the source, so don't quote it: `check-draft` refuses a quotation with it. The
words of a result are cut in the same way, and also begin with `[cut off before this] …` if
something stands before them. So are the texts in `recall`, `memory`, `quote` and the lists
of linked records. The title of a message is its first 140 characters, and ends with `…` if there
are more, or with that note where no other words stand beside it. If a message stands under two
results, the second one has only its start, which ends with `… [cut off here, whole above]`. If the message is itself among
the results, `text`, `clipped`, `id`, `cid` and `kind` are all that is repeated. If
more than three messages cite a result, `about` says that the others have only IDs. `memory`
and `quote` show the words of all that they list, under `record`. If there are more than five,
`about` names the command that lists them all, `droidspace related ID`. There is no such tool
over MCP or in bb. There, `about` says to search for the citation of the message, which finds
those that have it in their text.

**A change can be taken back by a message that cites only the change.** If somebody cited a
later message in turn, that message has `followups` too. `latest` has the last word: the
latest message that nobody cites, among all that follow and that don't stand beside the same
result yet. If there are others, `about` says how many. This looks at up to 50 messages, and
says "At least" if there are more. If `latest` and `about` are both missing, everything that
follows already stands beside the same result. `memory` and `quote`
show the same under `record`. The last word has the room before the message that it is about.

**In the console, an opened message says at the top how many later messages mention it.** The
line leads to a list below the message: the latest five that cite it, and the last word on each
of them, newest first and never cut. Each entry says what it is about, from which account
it was shared and when, and names its conversation. The account doesn't show who wrote the
words. If nothing is listed, that proves nothing: somebody can have withdrawn a later message.
Below that, "What this decision cited" has the whole words of each record that it cites, with
its date and how long before the decision that was, because an old reason can read like the
newest word. It also says if a message after the decision mentions that record, or if an app
shared a newer version of it. Other records that link to the message say when they were shared
and from which account. A record of an app says when it was updated at its source. If there is no
time that can be read, the page says "No date given."

A search result for an app record shows them on the linked message in
`contexts`. Open each one with `droidspace memory ID --cid CID` before you rely
on the message. It may agree, correct it or only mention it. A message that
contradicts this one without citing it is not listed.

## See when a message relies on something old

A handoff keeps the citations it was written with, so its words can describe a
setting that has changed since. When a search with `evidence` returns a message
whose text cites a superseded passage, the message has `supersededCitations`.
The same holds for a reply that is shown under `replies`, and for a later message under
`followups` whose citation is shown. There, `items` has only the first of them.

```json
{
  "total": 1,
  "items": [
    {
      "citation": "dsc1_…",
      "id": "…",
      "cid": "…",
      "newer": [{ "id": "…", "cid": "…", "revision": "…" }]
    }
  ]
}
```

`id` and `cid` name the cited record and `newer` names the records to open
instead. The check covers the first 16 citations of a message, including those
made under [an earlier mapping](lenses.md#cite-across-mapping-versions). For a later message
under `followups`, it leaves those out, and `droidspace handoff check MESSAGE` shows them. Without
the field, none of them is known to be superseded. It doesn't mean that all of
them still resolve. For that, run `droidspace handoff check MESSAGE`. `recall`,
`prior` and `search --messages` read messages alone and never have the field.

## See more results, or read around one

A search shows up to ten results. If there are more, `next` holds the citation to
continue after, with the same words.

```sh
droidspace search ferry ramp
droidspace search ferry ramp --after NEXT
```

A result is one passage. To see what was said before and after a message, read its
conversation in order, oldest first.

```sh
droidspace conversation MESSAGE_ID
droidspace conversation THREAD_ID --after MESSAGE_ID
```

With the ID of a message it starts just before that message. With `threadId` from
the result it starts at the beginning. A reply always follows what it answers, even
if the writers' clocks disagree. `next` continues the same way. A long text is cut
and has `clipped`, so open its citation for the whole. New records can arrive between
two pages. If the one you continue after is gone, start again without `--after`.

**A result says if its conversation goes on.** The next message of a conversation usually cites
nothing, so it isn't among the `followups`. If later messages of the conversation are not in
the answer, the first result of that conversation has `goesOn`. An opened message and a
quotation have it too.

```json
{
  "total": 4,
  "about": "4 later messages of this conversation are not in this answer. They can be about something else. Read on with: …",
  "last": { "citation": "dsc1_…" }
}
```

- **Read on before you say that something is still open.** `about` has the command for it. Droidspace
  doesn't know whether the later messages are about the same as the result.
- `total` leaves out Git links and the messages that the answer shows elsewhere. It also leaves
  out a source of the result that was [shared again](#if-a-source-changed), because its words
  aren't what was cited.
- `last` cites the last of those that it counts. In a long conversation, what you look for can be
  before it.
- Later means later in the order of `droidspace conversation`. A message that was shared with
  `droidspace share` has the time at which it was shared.
- If `incomplete` is there, or `unread` in `keptWriters` is above zero, `about` begins with "At least".
- Without `goesOn`, there can still be later messages: some may not be shared, or missing in this read.

**So does a passage of an app's record.** A search finds one passage of an issue or a pull request.
If later comments aren't in the answer, `goesOn` counts them, in the same form. `about` says how to
open the record or, if there is only one, the comment itself. An opened record shows all its
passages, so it has no `goesOn`.

- **It says "later" only if that is sure.** A comment is later if its time is after the last change
  of the words that were found. If the app gives those words no time, an older shared copy of the
  record that has them already shows how old they are.
- **If nothing shows how old the words are, it counts all comments that aren't in the answer.** That is
  so for the description of an issue that an app shared only once and gave no time. Then `about` says
  "It isn't known if they are later than these words".
- If the comments have no time either, there is no `goesOn`, because nothing says which is the last.
- If the app only says when a comment last changed, `about` says "written or edited later". Such a
  comment can be an earlier one that somebody edited.
- Without `goesOn`, there can still be later comments. Open the record before you say that there are none.
- An older copy of a record has none, because its `observation` leads to the newest one.

In bb, an answer has a size limit. If it is reached, `cut` stands near the start, counts what is
missing and says how to find it, and `showing` counts only the results that are left. `goesOn` goes
before any result does. If results had to go too, its `about` begins with "At least". If an opened
record is too long, its `goesOn` counts the passages that did not fit and cites the last one.

## Follow a decision or commit to what apps share

A search finds words. To follow links instead, start from a record or a commit.

```sh
droidspace related DECISION_ID
droidspace threads-for HTTPS_REPO OID
droidspace commits THREAD_ID
```

`items` has the messages and Git links. `linked` has the records that apps share
about them, such as an issue and a pull request with its reviews. `through` says
why each is there: it `cites` a message, or it names the `commit`. Similar words
never count. Up to five records are shown, each with up to five of its passages.
Every passage has its own citation, and its author if the record names one.
`droidspace why HEAD --space` lists them under `history`.
`droidspace memory ID` lists `linked` too, also over MCP as `resource` and in bb.
From the ID of an app's record, `related` leads back to the messages.

**`citedBy` has the decisions, alternatives and handoffs that cite an app's record** as
`dsc1_…` in their text. `related ID`, `memory ID` and the console show it, and `linked` shows
the record from the message.

- Decisions come first, then the newest. Up to five are shown. `total` counts all.
- **A citation of an older version counts.** `cites.id` is the version that the writer cited, and
  `cites.observation` leads to the newer one.
- A decision also counts if a message that it cites cites the record. `through` names that message.
- If the owner now holds the cited passage back, the link stays and `heldBack` says why. Its
  words are not shown.
- A key such as `ISSUE-7` in a text is no link. `search ISSUE-7` finds the texts that name it.

A link says that the writer cited the record. It doesn't say that they were right.

`relations` in `droidspace memory ID` has the links that the record itself makes. For
each one that you can open, `record` gives its kind and its first words with their
citation, so you see what it cites without opening it. Open it before you rely on it.
`followups` there, and in `droidspace quote`, has the same for each later message that
cites the record.

### If a source changed

Somebody can withdraw a message and share it again under the same key. A decision that cited
the first version stays readable, but the words that it cited are gone. Its link then says so:

```json
{
  "kind": "cites",
  "status": "unavailable-or-changed",
  "changed": true,
  "thereNow": "…"
}
```

- **`changed` is about the source, never about the record that you opened.** A record is there
  under the same key, but not in the version that the link names. Nobody can tell whether it
  changed later or never had that version, because a writer can name any.
- **`thereNow` is the ID of the record that is there now.** Don't quote it as what was cited.
  Only an opened record has it. It is missing if you can't open that record.
- Without `changed`, no such record was found.
- `droidspace read ID` has the same in `changedSources`.
- What is there now doesn't count the decision among its `followups`. An answer to an earlier
  question doesn't answer the one that is there now, and a commit isn't linked to it.
- `quote` opens only the exact version. `handoff check` refuses such a message, with exit code 2.
- An [archive](recovery.md) leaves these records out and counts them in `omitted`.

## Check a text before you share it

Copying is where quotations go wrong. A citation gets cut short, or a word goes
missing. Before you share or hand over a text that quotes this Space, run this:

```sh
droidspace check-draft report.md
droidspace check-draft < report.md
```

**Check the whole text that you send**, with its lists and appendices, not only the report's
body. `covers` says how many lines the check saw. If you add or change anything, check again.

It reads the Space and compares on your computer. The text goes nowhere. `problems` has the
line and one of these for each:

| `problem`              | Meaning                                                                                                              |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `incomplete-citation`  | A citation is cut short, and no single whole one in the text completes it. `use` has the only one here that fits     |
| `unavailable-citation` | It doesn't open. That's fine if your text says so. For an ID after `dsc1_`, `use` has the citation of that record    |
| `held-back-citation`   | The owner chose not to show its words                                                                                |
| `words-not-found`      | The quoted words aren't in the passage cited for them                                                                |
| `cut-off-quotation`    | The quotation has a note of Droidspace, such as `[cut off: …]`. Read the rest                                        |
| `possible-secret`      | A likely password, key or token. It can't be shared [like this](decisions.md#a-text-with-a-likely-secret-is-refused) |

- **It changes nothing in your text.** Put the citation from `use` there yourself, once its words are
  the ones that you mean. The words beside a cut citation are compared with that one.
- **Cite right after the quotation**, as `"words" [dsc1_…]`. Or use a label, a number or
  a letter, as in `"words" [T-a]` or `"words" [3]`, and a list that gives each its citation.
  A range such as `[1–3]` works too. After several of them, or if an entry of the list has
  several citations, any of the passages may have the words.
- **If it isn't clear which citations a reference means, the quotation counts as not
  checked, never as wrong.** An example is a second citation in the paragraph after its entry.
- Case, spacing, quote marks, emphasis and closing punctuation don't count. A missing word
  does. Mark what you leave out with `…`, and what you add with brackets.
- **A citation can also come before the words**, as in `[dsc1_…]: "words"`, with several on
  one line. Between two quotations, the stops and the words around it tell which one it
  belongs to. If that isn't clear, the quotation counts as not checked.
  An arrow, as in `searched "words" → dsc1_…`, links nothing.
- `outcome` is `partly-checked` if a reference beside a quotation is unclear or leads to no
  citation that opens. `unchecked` lists these as `unfollowed`. A quotation with no reference
  beside it, such as a search term, is normal. It adds to the count in `note` only.
- `tooLong` is there only if [no single message can hold the text](cli.md#how-long-a-message-can-be).
  It has the numbers. It isn't a problem and doesn't change the exit code, because the check can't
  know whether you want to share the text here or send it elsewhere.
- The command exits with 2 if it finds a problem. It exits with 1 if the only
  problem is a citation that doesn't open while part of the Space can't be read now.
- **Apart from likely secrets, it compares words only.** It doesn't judge whether a
  passage supports a claim, or who said it.

## A repository invitation

A team may put a single canonical Space reference in a file named
`.droidspace` at the root of its checkout. The optional final newline is fine.
Example for a synthetic project:

```text
at:space/did:web:team.invalid/at.droidspace.project/reconnect
```

Committing this file discloses the project identifier and authority to
everyone who can read the repository. Keep it untracked if necessary. Get
an invitation from the Space owner first. In the directory containing that
file, run the following with a new profile name and your own PDS.

```sh
droidspace join
droidspace join https://pds.example.org --profile garden
```

Both commands are offline. Independently confirm the Space reference with
your team and check the account server. Repeat the second command with
`--approve DIGEST` from its preview to start reader OAuth. Complete the local
callback on that machine. Verify access with `droidspace doctor --profile garden`.
A repository cannot choose your server, enable publishing, grant access or
configure Git. For Git lookup, configure [your local mapping](why.md) separately.
