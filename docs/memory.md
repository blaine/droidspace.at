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

| `outcome` | Meaning                                                           | Where                      |
| --------- | ----------------------------------------------------------------- | -------------------------- |
| `match`   | One passage has every term, the exact phrase or the exact ID      | `matches`, `total`         |
| `partial` | No match. Some resources have at least two terms and half of them | `partials`, `partialTotal` |
| `none`    | No passage shares enough of the words                             | `note`, and any `leads`    |

If there is no match, `leads` can hold up to five more records that share at least
two words with the question. See [Read leads with care](#read-leads-with-care).

`none` doesn't mean that there is no evidence. The source may use other words, so
try those. A search for `ignored` does not find “ignore”, for example.

A resource is partial when either of these holds.

- Its title and any one passage hold at least two terms and at least half
  of them. Terms scattered over other passages do not add up, because common
  words in a long thread would then answer an unrelated question.
- Its passages hold every term between them, but no single passage does.

Each partial hit quotes the passage with the most terms and lists `found`
there, `missing` from the whole resource, and `elsewhere`, with the field,
anchor and citation of another passage that has the term. A partial hit is a
lead. Read the resource before relying on it. Terms never combine across
resources or writers. `matches` and `total` never include partial hits.

A `match` can have up to five `partials` beside it, for resources without a full
match.

A handoff often repeats a question and ranks above its own evidence. If a record
that it cites also shares the words but didn't fit, the hit has `citedMatches`:
up to five of those records, each with the citation, the cited words and their
author. Each record is listed once, with the first message that cites it.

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

Among equally good hits, a [superseded](#tell-old-observations-from-new-ones)
observation comes last.

### Read leads with care

A long question has words that no record repeats, so it rarely matches. `leads`
then lists what to read next, and `found` the words that each one shares.

- Each conversation and each item of an app gives one lead, the best record in it.
- Rare words count for more, and endings such as s, ed and ing are ignored.
- `reply` is the latest reply, if the lead is a question. `decisions` holds up to
  two decisions or rejected alternatives from the same conversation. Read them as
  well as the lead, because the answer is often there.

**A lead only compares words. It is not a match, and `outcome` stays `none` or
`partial`.** An unrelated question gets leads too. Unless one of them answers the
question, treat it as unanswered.

`node scripts/measure-leads.mjs` shows how that works out in 411 invented records,
with questions by someone who had not seen this code. Of 14 long questions kept
aside until the rule was fixed, 12 showed the answer. Before, none did. Of 20
questions that the records can't answer, 15 got leads and all of them stayed at
`none`. Four questions that used other words for the same thing got nothing.

Plain keywords match any part of a word, so `sync` finds `githubSync`. Once
the query contains a question word, terms match whole words and the endings
s, es, ed and ing. There are no synonyms and only English question words are
set aside. A query of question words alone matches as an exact phrase. The
web reader applies the same rule, and also searches names, IDs and actors.

A wider rule for English endings, in which `running` also finds “run”, was
measured with `node scripts/measure-search.mjs` and not adopted. With this
documentation as the records, 40 unrelated questions gave 3 partial results
instead of 2. In return, 10 questions that used another form of the right word
gave 5 full matches instead of none.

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
last revision of every item can be found without opening the records.

A record without exactly one `source` passage has no `observation`. Another
writer's record of the same item never supersedes this one. A superseded
record stays searchable and its citations still resolve. The order rests on
what the writer reported, not on proof that the source has not changed since.
For a record from an installed app, `app` gives that app's status and
[last reported run](apps.md#operator--contribute-and-report), which can show that
a source has gone quiet.

## Say who wrote a passage

`sharedBy` is the account that shared a record, the same as `ref.repo`. For a
decision or a question, that is also who made it. For a shared exchange or an app's
record it is only who shared it, not necessarily who said or wrote it. `evidence` and `quote`
give a passage's `authorId` if the source names one. Otherwise `author` says that
none is recorded.

`itemActor` is who the record names for the whole item, such as the person who
opened a pull request. **They didn't necessarily write the quoted words**, which
can be a reviewer's. It comes from the `actor` of the [mapping](lenses.md#write-a-lens).
An app author can record more passage authors with `authorId` there.

A message has a `speaker` instead, `user` or `assistant`, as in `recall` and `read`.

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

A search result for an app record shows them on the linked message in
`contexts`. Open each one with `droidspace memory ID --cid CID` before you rely
on the message. It may agree, correct it or only mention it. A message that
contradicts this one without citing it is not listed.

## See when a message relies on something old

A handoff keeps the citations it was written with, so its words can describe a
setting that has changed since. When a search with `evidence` returns a message
whose text cites a superseded passage, the message has `supersededCitations`.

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
made under [an earlier mapping](lenses.md#cite-across-mapping-versions). Without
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

## Check a text before you share it

Copying is where quotations go wrong. A citation gets cut short, or a word goes
missing. Before you share or hand over a text that quotes this Space, run this:

```sh
droidspace check-draft report.md
droidspace check-draft < report.md
```

It reads the Space and compares on your computer. The text goes nowhere. `problems` has the
line and one of these for each:

| `problem`              | Meaning                                                                   |
| ---------------------- | ------------------------------------------------------------------------- |
| `incomplete-citation`  | A citation is cut short, and no single whole one in the text completes it |
| `unavailable-citation` | It doesn't open                                                           |
| `held-back-citation`   | The owner chose not to show its words                                     |
| `words-not-found`      | The quoted words aren't in the passage cited for them                     |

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
- The command exits with 2 if it finds a problem. It exits with 1 if the only
  problem is a citation that doesn't open while part of the Space can't be read now.
- **It compares words only.** It doesn't judge whether a passage supports a claim, or who
  said it.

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
