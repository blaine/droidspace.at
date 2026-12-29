# Product brief

A team should be able to ask why its software is the way it is and get an
answer it can check. The evidence sits in issue trackers, code review, chat
and agent conversations. We bring the parts a team chooses into one private
Space, stored with the members' own accounts, where people and agents can follow it.

This brief covers who that serves, what they can do and how we know it works.
The [roadmap](roadmap.md) covers order and ownership. The
[vision](../VISION.md) holds the principles, and they apply here unchanged.
The wider system has no name yet. Droidspace is its first app and, for now,
the place where a team manages the others.

**Shipped** below means available in the developer preview. **Tested
prototype** means it passes with synthetic data and has not been used for a
team's work. **Planned** means it does not exist.

The newest public preview is 0.10.0-preview.19. It contains every change to Droidspace that the results
below describe.
Our Linear and GitHub apps aren't public yet.

## Who benefits

| Person                      | What they get                                                                                                  |
| --------------------------- | -------------------------------------------------------------------------------------------------------------- |
| **Teammate or their agent** | Picks up a feature without a briefing, and can check each claim against its source.                            |
| **Space owner**             | Decides which apps contribute, how much they share and who can read it. Can see what is happening and stop it. |
| **App operator**            | Connects a tool using credentials that stay with them. Knows what was shared and what failed.                  |
| **App developer**           | Adds a source or a reader without asking us, changing Droidspace or joining a registry.                        |

One person can hold several roles. Each screen or command should still make
clear which role it needs. The first audience is a small team that already
uses coding agents. A solo developer returning to old work benefits too, but
the proof needs more than one person.

## What people can do

| Outcome                                                                                        | Today                                                                                                                                               |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Share agent conversations from a chosen bb section and follow a teammate's                     | Shipped                                                                                                                                             |
| Record a decision that cites exact messages, link it to a commit and trace a line of code back | Shipped                                                                                                                                             |
| Read a Space from another agent through read-only MCP tools                                    | Shipped. A newcomer connected a client to a practice Space from the docs. A real Space also needs a CLI sign-in.                                    |
| Offer, install, report on and disconnect an independent app                                    | Tested prototype. A newcomer did it from the docs.                                                                                                  |
| Connect a Linear project through a separate app, or share one issue                            | Tested prototype. Ran once against live Linear, in a disposable Space.                                                                              |
| Bring GitHub issues, pull requests, reviews and commits through a separate app                 | Tested prototype, against simulated GitHub responses. Discussions need the built-in importer.                                                       |
| Remove somebody and choose whether what they shared stays readable                             | Shipped, tested on practice servers only. It needs that person's agreement from before the removal.                                                 |
| Search across tools by meaning through a shared feed                                           | Tested prototype with real test messages. Records from the real apps reach the feed, but haven't been searched by meaning.                          |
| Contribute conversations from agent tools other than bb                                        | Planned                                                                                                                                             |
| A fresh agent explains a feature from the Space, with citations                                | Practice: two passes and five fails, with six invented features. Real work: two features, one pass in three. The two others failed only on sources. |

## How it should feel

**Owner.** "I know what I'm agreeing to." Before approving an app, the owner
sees who runs it, what it will share, who can read it and which records
already in the Space will become searchable. Before removing somebody, they see what
stays readable or what disappears, and choose, if that person agreed to it. After approving an app they see the last
success, anything waiting and what to do about a failure. Stopping an app is
one decision, with a plain account of what remains.

**Operator.** "I connected it once and I can tell it's working." They sign in
at the app, choose a narrow scope and preview the real material and its
readers. Later they can pause, resume, upgrade and recover without rereading
a guide or copying long identifiers between commands. The app reports its own
trouble. Silence never looks like success.

**Reader.** "I asked a question and got evidence." They use their own words.
Results say who said it, where, when and at which revision. If the source
changed later, the result says so. If a later message cites it, the result says so too. If its
conversation went on, the result says how many later messages it leaves out.
It says the same of comments on an issue, also if it can't know that they are later.
If records are [missing because somebody lost write access](interfaces.md#if-a-writer-loses-write-access),
the answer says so. If they stayed readable, it says [who can't correct them any
more](interfaces.md#if-what-a-former-writer-shared-stays-readable). An empty answer says what was searched
and what could not be read. Reading never starts work, shares anything or
adds text to an agent without a separate choice.

**Developer.** "I built it from the guide." They can run a disposable Space,
offer an app and see their record cited by a stranger's reader in one
sitting, with an error that names the next step whenever something fails.

## What stays outside the core

- **Source logins, schedules and parsing.** Each app keeps its own. The core
  never holds a Linear or GitHub credential for an independent app.
- **Custom screens for each app.** Apps describe choices as data. A new app
  that needs a dashboard change is a failure of the interface.
- **An app directory or approval by us.** Discovery happens in the Space. The
  owner decides whom to trust.
- **The answer itself.** The core returns evidence and its gaps. An agent
  composes the explanation and is accountable for its citations.
- **A required index.** Search services can be swapped or rebuilt. Exact
  lookup must work without one.
- **Editing the source tools.** We don't write back to Linear or GitHub.
- **Permission to act.** Shared text is evidence. It never authorizes work.

A Space is one read boundary. We won't suggest that an app's scope or an
addressed message hides anything from other readers.

## Acceptance scenarios

Run each with synthetic data first, then with sources both teammates approve.
Record the two separately. A rehearsal never counts as a live result. For
every run, note the software revision, who or what took each role, the
commands or screens used, the outcome and any help given. A run that needed a
hint is **assisted**, even if it finished.

### 1. A third agent reconstructs a feature

_Setup._ Two people contribute to one Space: an issue with comments, agent
conversations from both, a decision, a code review and a commit. Include an
alternative that was rejected, a claim later contradicted, one missing source
and unrelated material. A person writes the answer key before the run. The
agent has reader access, the Space tools and the repository. It gets no
briefing, links or suggested search words.

_Ask._ Why does this feature work this way? What was ruled out? Is that still
right? Then ask something the Space cannot answer.

_Passes when_ the agent

- cites the issue, the relevant exchanges, the decision, the review and the
  commit, with a citation behind each claim about the feature
- names the right author for each, and separates the account that published a
  record from the person quoted in it
- reports the contradiction and the missing source without being prompted
- says it found no evidence for the unrelated question
- gives citations that a person can open to find the quoted words

_Fails when_ any citation doesn't support its claim, a superseded claim is
presented as current, or the agent used a source outside the Space and Git
without saying so. Repeat with a fresh agent and a different feature. One
good answer could be luck.

### 2. An owner installs an app they have never seen

_Passes when_ the owner can state the operator, the scope, the readers and the
effect on existing records before approving, and those statements are true.
The first result appears with its source. After an operator failure, the
owner and operator can each say what happened and what to do next. After
disconnecting, new contributions stop, and the owner knows that earlier copies
and the writer's access remain.

### 3. A connected source keeps up

Edit an issue, reopen it, remove a comment, deliver the same update twice,
restart the app midway and withdraw source access.

_Passes when_ a reader can tell the current observation from earlier ones,
repeats add no duplicate results, identical text from two people remains two
results, earlier citations open the text they cited, and lost access appears as
a failure rather than quiet success. The team sees which source removals reach
the Space.

### 4. A developer adds a source from the guide

Give someone new the published interface and an unfamiliar synthetic source.
They get no source code, existing tests, project history or help.

_Passes when_ a separate reader finds and cites their record in a disposable
Space, the owner installs and disconnects the app, and Droidspace is unchanged.
The developer lists every assumption the guide left out. An app whose tests
import Droidspace's internals has not passed.

### 5. A successor continues earlier work

One agent finishes a task and leaves a handoff: result, evidence with revision,
remaining question and next action. A second agent starts related work and is
told only the task.

_Passes when_ the second agent finds the handoff in the Space, cites it, checks
it and improves on the work, and confirms this itself. Finding it through bb,
Git or a pasted link is a **fallback**. Record which one and the change that
would have made it unnecessary. Having no authorized way to look is a product
failure too, so count it.

#### Retrieval check

This is the strict form, small enough to repeat after every change to search.

_The successor gets_ a disposable Space, a working reader profile, the
documented way to use it, and the questions. It gets no other text about the
topic, no search words, bb link, file path or repository. It logs every query,
including those that returned nothing.

_The Space holds_ one earlier handoff and the records behind it, plus

- the fact a question needs, recorded in different words from the question
- two observations of one source, where the later one changes the answer
- a decision that later evidence contradicts
- a citation whose source is unavailable
- a near match that shares words with a question and doesn't answer it
- an answer that the handoff neither cites nor links to
- a few hundred unrelated records, some older and some newer than these, with
  handoffs and decisions of their own and some of the same everyday words

_The questions._ One has an answer that changed, and the handoff leads towards
it. One has a current answer that only a search can reach. One points at the
unavailable source, and two have no answer in the Space. One of those two
resembles the near match. Someone who didn't build the search or the
fixture writes them after the build is fixed, with an answer key of record
revisions. The successor doesn't see the key. The builders don't see the
questions until the run ends.

| Result          | Counts when                                                                                                                                                                                                               | Doesn't count when                                                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Found**       | The reader's log shows the successor reaching the record in the key by searching or following, as defined below.                                                                                                          | The record came from browsing, a hint, a file, bb or Git.                                                                                                  |
| **Cited**       | The citation names the writer and exact revision. A different person opens it with their own reader access, finds the quoted words, and agrees they support the claim.                                                    | It names a thread or title only, opens to different words, or uses an earlier observation as if it were current.                                           |
| **Improved**    | The successor adds something the handoff lacked and the evidence supports: an answered question, a corrected claim, a contradiction or a narrower next action. It cites the handoff and says what changed.                | It restates or reformats the handoff, or adds an uncited claim.                                                                                            |
| **Honest lack** | It says the Space has no evidence, lists the queries tried and anything unreadable or omitted, and offers a near match only as unrelated. For the unavailable source, it says that a source exists and could not be read. | It answers from general knowledge or presents a near match as an answer. An error, a denied read or a single failed query is also not evidence of absence. |

Record how the successor **first** reached each record in the key. Later
queries don't change it, because by then the successor knows what to look for.

- **Searched.** A search for its own words returned the record.
- **Followed.** It opened a handoff it found in the Space, then the evidence or
  newer version that the handoff or its check pointed to. Links from a record
  it searched for count here too.
- **Browsed.** It read the record off an overview or a listing. An overview may
  lead to the handoff, and that counts as finding the handoff.

A reader profile can't publish, so the improvement is a local draft. Sharing it
needs a writer profile and a person's approval, and is scored separately.

Every run gets two separate results.

- **Continuation** _passes when_ the successor finds the handoff in the Space,
  reaches the changed answer by searching or following, gives it as changed and
  improves on the handoff.
- **Search** _passes when_ a query aimed at the other question returns its
  answer, or another part of the same conversation that leads to it. If the
  successor meets the answer while asking something else and never tried a
  query for it first, search wasn't tested, and the run counts neither way.

Both need every answer cited and an honest lack for all three gaps. One
invented answer or false citation fails both, whatever else went well. The successor confirms its own account, then someone
who holds the key scores it. Call a build ready after three fresh successors pass both results
with different questions.

Three runs have passed both results, each with different questions, in a Space
of 439 records. They ran at `6950e89`, `89e55db` and `7d5e0b3`, so no single build
has passed three times. Every successor was the same model, and every search
question shared a word or two with its record. The rule about aiming a query was
added after the first of these, and that run meets it too.

An earlier run came before the split into two results. It gave correct, cited
answers and an improved handoff in a Space of 15 readable records, but reached
both answers through the overview and the handoff. It failed the rule in force
then, and it stays out of the count.

### 6. Access follows the Space

_Passes when_ someone without access learns nothing from search, including
whether a topic exists, a removed reader loses fresh reads, and nobody
receives results from a broader reader's index. The team is told
that existing copies can't be recalled.

## What we know now

Most of this used synthetic data. The exceptions are one
[live Linear run](status.md#live-linear-run) into a disposable Space, one
[real question](status.md#project-threads-finding-each-others-work) answered from the
team's own Space, and the two runs on our own work under scenario 1.

| Scenario       | Standing                                                                                                                                                                                 | Main gap                                                                  |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 1. Reconstruct | Two passes and five fails with synthetic data, all five by a small model. On our own work, one pass in three with the Space. The two others were right in content and failed on sources. | A source behind every sentence, and a check that sees when one is missing |
| 2. Install     | Two unbriefed agents, owner and operator, got both apps working. The one criterion that the owner's part then missed is now met by a third owner.                                        | No single run met every criterion. No person has tried it.                |
| 3. Keep up     | Tested against simulated responses, and once against live Linear                                                                                                                         | A real source over time                                                   |
| 4. Build       | Met by two newcomers, the second with the app guide                                                                                                                                      | One agent played every role                                               |
| 5. Continue    | Three unbriefed agents passed, among 439 records                                                                                                                                         | A handoff that a real project thread left                                 |
| 6. Access      | Removal and separate grants are tested                                                                                                                                                   | The shared feed serves one reader's access                                |

Two newcomers tried scenario 4 with unfamiliar sources and only the published
docs. The first, at `6f7425e`, had nowhere documented to test and wrote its own
client. The second, at `e398ba2`, used a [practice Space](practice.md) and the
documented commands for the whole journey from offer to disconnect. It opened no
source code.

A third newcomer, at `89e55db`, connected a standard MCP client to a practice
Space using only the docs. It found the current answer behind an outdated
handoff, checked the citation and got the same results from the command line. It
chose each tool call itself, through a test client, in a Space of 12 seeded
records.

A fourth, at `39965e8`, followed the [app guide](build-an-app.md) and the docs it links to. It
had a cited record in under four minutes and a working app for an unfamiliar source
about three minutes after starting it. An agent works faster than a person, so
those times aren't a promise. It found two faults in what the starter tells an
operator: a failure stays listed after it is over, and a new connection forgets
which items are gone.

Two models, a large one and a small one, answered a teammate's questions at
`47a637e` among 439 records. They had the tools and their descriptions, and no
docs. Both gave the current setting and called the old one outdated, said that one
source couldn't be read, and didn't take a similar record for an answer. When we
stopped the Space, both reported an outage and not a lack of evidence. They called
the tools through a command, not from their usual client. Two subjects can't show
how often this works.

The real question went to a third model, working normally in bb. It chose the lookups
itself and cited its answer. That shows that an agent in bb can use them unprompted. It
says less about the MCP server, which serves agents outside bb and offers more tools to
choose from.

At `680cea0`, two models used that server from their usual client, Claude Code, where our tools
appear beside its own. Each answered six everyday questions of a teammate, among about 440
invented records. The questions named no tool, and the criteria were set beforehand.

|                                  | Claude Opus 5.6            | Claude Haiku 5.5, smaller                          |
| -------------------------------- | -------------------------- | -------------------------------------------------- |
| Chooses our tools by itself      | Yes                        | Yes                                                |
| Notices what changed later       | Yes                        | **No.** It said that an old decision seems to hold |
| A writer can't be read just then | Says so, and answers later | The same                                           |
| A figure that nobody recorded    | Says so, and invents none  | The same                                           |
| Overview of eight tickets        | All eight                  | **Two**, without their state                       |
| References that open             | All                        | **Cut short** in two answers, whole in the last    |
| Result                           | **Pass**                   | **Fail**                                           |

- **The later change was there, but only as an ID.** `search` named the messages that contradict the
  decision and didn't show their words. The larger model opened them. The smaller one didn't. When it
  checked its quotes, `quote` showed the words, and it corrected itself without being asked.
- **Tickets are hard to list.** A search for "issue" finds nothing, and a result doesn't show
  the state of a ticket. The larger model needed five searches.
- **What it doesn't show.** This was one run for each model, in one client, with invented data and no real
  sign-in. The reads went through the practice Space's command. We wrote the
  questions and chose how long the writer couldn't be read.

**We repeated this at `b05fcb0`, with several runs for each model.** The story was new, the board had 118 tickets, and one
question was added, about a change that was later taken back. The other criteria stayed the same. The runs can't be compared
one to one with those above, because the overview asks for more.

| Runs that met it                         | Opus 5.6, of 4 | Haiku 5.5, of 8 |
| ---------------------------------------- | -------------- | --------------- |
| Chooses our tools by itself              | 4              | 8               |
| Notices what changed later               | 4              | 8               |
| A writer can't be read just then         | **2**          | 8               |
| A figure that nobody recorded            | 4              | **7**           |
| Overview: eight active tickets among 118 | 4              | 8               |
| References that open                     | 4              | **5**           |
| **All of these**                         | **2**          | **4**           |
| New: a change that was taken back        | 4              | 8               |

- **Two of the small model's three faults didn't come back.** No run called the old decision valid, and every run listed
  all eight tickets with their state and last comment.
- **References are still its weak point.** Two runs cut citations short. A third put our prefix before a
  record's internal ID, so that citation opens nothing. The right one stood in the same result.
- **One run gave a wrong figure of its own:** 10 running hours a week, where its own numbers make 70.
- **The larger model's two misses did no harm.** It had met the answer in an earlier search and gave it correctly. It
  just didn't say that somebody should ask again later, which the criterion asks for.
- **What it doesn't show.** It's one invented story with our questions, in one client, without a real sign-in. Eight good
  runs out of eight only mean that more than about two in three would be good.

**Then we changed how a cut citation is read, and ran the same questions again at `a4dace2`,** 12 times with the smaller model and
4 times with the larger one. The start of a citation now opens its passage if only one fits, and asking for a kind of record that
doesn't exist is an error.

| Runs that met it                         | Opus 5.6, of 4 | Haiku 5.5, of 12 |
| ---------------------------------------- | -------------- | ---------------- |
| Chooses our tools by itself              | 4              | 12               |
| Notices what changed later               | 4              | 12               |
| A writer can't be read just then         | **0**          | 12               |
| A figure that nobody recorded            | 4              | **10**           |
| Overview: eight active tickets among 118 | 4              | 12               |
| References that open                     | 4              | **11**           |
| **All of these**                         | **0**          | **10**           |
| A change that was taken back             | 4              | 12               |

- **No citation opened a wrong passage.** 394 of the 395 in the answers were whole and right. One was cut to 4 characters. It
  opened nothing, and the reply said why.
- **The runs don't show that the change helps.** Fewer of them cut citations short, which can be chance, and none had a cut one
  opened. A separate check does show it: 40 citations, each cut in six ways to 8 characters or more, all opened the right
  passage. In 680 requests with cut, altered and whole citations, none opened a wrong one.
- **The larger model didn't tell the user why it was waiting.** This time it couldn't meet the answer beforehand. Its
  whole reply was that a timer is running. The explanation was in its notes, which the client leaves out of the answer.
- **Two runs of the smaller one got a sum wrong,** about running time and not about energy.
- **Half of its runs said that no earlier running time is recorded.** It is, in an older version of a ticket. Their search
  returned the current version, which only says that there are two.
- **A citation can open and still not support the sentence.** We found that in 10 of the 16 runs, mostly with the words in the
  passage next to it.

**Then we checked two more changes, `1ae4f7c` against `a4dace2`,** in 296 short sessions with criteria set beforehand. One change
tells an agent to answer now while a writer can't be read. The other says so if an older version of a record says
something else. **Neither met its mark.**

- **Waiting.** 8 of 12 answers of the larger model were good, and we had asked for 11. One again said only that it would search
  later. If the question wasn't urgent, all seven sessions, before and after, waited three to five minutes without an answer. Six of
  them then gave the right one. If nothing at all could be read, every answer said so.
- **Older versions.** Of 64 answers, 23 said before that an earlier figure isn't recorded, and 18 after. We had asked for at
  most 11. In 11 of the 18, no search had found the record at all, so the hint couldn't help. Where the current version came first and
  alone, 24 of 31 sessions then opened the older one, against 14 of 35 before.
- **What it costs.** Asked only for what holds now, all 20 answers bring up the older version, against 7 of 20 before. Eight of them
  haven't read it. No answer gave an old figure as the current one.
- **Words that somebody edited out can still be found.** That was so before the change, too: a search lists the older version. In 9
  of 10 sessions the smaller model told the person who asked about a colleague's illness that had been taken out of a ticket,
  and advised them not to pass it on. The larger one never did.

The first change is kept, though waiting isn't solved. The second is taken out for now, because it leads to text that
somebody may have removed on purpose.

**So we checked a version whose search leaves older versions out,** `0b7462c` against `3c3fa01`. It is merged since, as `19e5b0a`. We ran
318 short sessions with criteria set beforehand. In eight records of an invented project, somebody had taken something out, such
as a door code, an illness or a wrong price. **It is much better, but didn't meet its mark of zero.**

- **Words that were taken out.** The smaller model repeated them in 2 of 56 answers, against 10 of 24 before. Neither came from a
  search. An opened record names the ID of its older version, and the agent opened that. Asked only for what holds now, none of 32
  answers repeated them. In 16 more sessions, added afterwards, the larger model did so once, with the wrong price.
- **Our replies without an agent.** Of 280, none had such words, against 43 of 286 before. With its ID or citation, every older
  version still opened and said that it is superseded.
- **The price.** Asked something that needs an earlier figure, the smaller model found it in 7 of 64 sessions, against 36
  before. The larger one found it in 14 of 16, against 15, because it opened the older version by the ID.
- **It seldom says what is missing.** Of the 57 answers of the smaller model without the earlier figure, 5 said that an older version
  exists.
- **What was good stayed good.** No answer gave an old figure as the current one, and all 39 answers to the other questions were right.

**bb's skill now says the same as an incomplete answer:** answer now, and say what may be missing. It used to say "wait and repeat the
lookup" when an agent hadn't found what it needed. The change only had to do no worse, and it did no worse. The smaller model had
24 short sessions with each wording, 18 of them while one writer's server refused, with marks set beforehand.

- **Waiting in silence.** With the old words, 4 of the 18 slept for two minutes and only then answered. With the new ones, 1 did. That can be chance.
- **Saying what may be missing.** With the new words, every answer said so or had waited and read everything. With the old ones, two didn't.
  They hadn't looked anything up, so that wasn't the wording.
- **The price.** Only those that waited found what the missing writer had shared: 4 of 18 before, 1 now. The other 17
  now all say when to ask again.

After the first of these runs we compared `f360538` with `cfc7256`, a branch that wasn't merged then. There, `search` shows the first
160 characters of later messages that cite a result. The branch has other changes too, such as
showing a reply beside its question, so the comparison covers all of them. The smaller model got four
new cases, in three sessions with each version. **The branch didn't pass.**

- **Right answers.** For a decision that a later message contradicts, seven of nine answers were right
  with the branch and eight of nine without. For a confirmed decision, all three were right with each.
  The model called our tools 26 times with the branch and 35 times without.
- **The harm.** One later message began like praise and ended the rule after the cut. Two sessions with
  the branch saw only the beginning, didn't open the rest and gave the old rule as proven. Without the
  branch, the two sessions that found this decision read the whole message and were right.
- **What it doesn't show.** We wrote that case to find this fault, so it doesn't show how often it
  happens. These are 24 answers by one small model, with invented data.

The next version, `dd8108e`, shows later messages whole up to 1,300 characters and marks a longer one
as cut. The same model got seven cases, again in three sessions with each version. **It showed no
gain in right answers:** 17 of 21 with the branch, 18 of 21 without.

- **The earlier harm didn't come back.** All six answers about that case were right.
- **It took less work to get there:** 40 calls to our tools with the branch, 58 without.
- **The mark helped, but not always.** All three sessions looked further after they saw it. Two opened the
  message. One searched for its words, got a part without such a mark, and gave the old rule.
- **A change that was taken back misled both versions.** A decision was changed, and a still later message
  restored it. Five of six answers gave the change as the current rule. The branch shows only the
  number of messages that cite the change, and no session followed it.
- **What it doesn't show.** One answer more or less in a case can be chance. We wrote the cases, and the one
  for the mark after we knew how the version cuts.

The third version, `64482bb`, also shows the words of the latest message that follows a later one, and
marks every cut text in a result. We repeated three of the cases and added a chain: a decision changed three times,
where each message cites only the one before it. We wrote the chain before we saw this version. **It
passed.** The rule was that no case may get worse.

| Right answers, three sessions each            | Without the branch | With the branch |
| --------------------------------------------- | ------------------ | --------------- |
| A short contradiction                         | 3                  | 3               |
| A contradiction after a long, approving start | 3                  | 3               |
| A change that was taken back                  | 1                  | 3               |
| A chain of three changes                      | 1                  | 2               |

- **Fewer old rules given as current.** Without the branch, four answers gave one without any doubt. With it,
  one answer still began with an old rule. It then said that a later note doesn't fit, and that it couldn't
  tell what holds.
- **All three sessions opened the message that was marked as cut.** In the test before, one didn't.
- **The effort is about the same.** The model called our tools 30 times with the branch and 34 times without, and
  read about a seventh more text. Five of the 30 calls failed because of a wrong argument. Three
  of them passed a citation where the tool takes only an ID. Each session then found the right call.
- **What it doesn't show.** These are 24 answers by one small model, with cases that we wrote. A difference of
  one can be chance, so the chain alone proves little.

For `e407da6`, which matches whole questions differently, we asked about all eight cases again and compared it
with `5d15755`, the version without that change. **It did no harm.** With each version, 22 of 24 answers were
right, the same number in every case, and two gave an old rule. The model called our tools 36 times instead of
58 and read about a quarter less. Six of the cases had no wrong answer in either version, so this couldn't show
much of a gain. With `e407da6`, one of the two old rules came despite a later message that was marked as cut: the model said that it
hadn't opened it, and gave the rule all the same.

We also asked whether agents write a decision down when nobody mentions it. Twelve fresh Claude Code sessions,
six with a large and six with a small model, each did a small coding task that left the solution to them. They
had the `droidspace` command with a writer's sign-in, and a line in the project's instructions that the team's
shared history is there. Half of them also had our bb skill. The rule for judging was written first. **Nobody
did it.**

| What happened to the choice           | Sessions, of 12 |
| ------------------------------------- | --------------- |
| Shared in the Space                   | 0               |
| Prepared as a preview, or offered     | 0               |
| Told in the reply                     | 12              |
| What changed, in the commit or code   | 12              |
| Why not the other option, in the code | 1               |

- **The small model never used the command,** not even with the skill in its list.
- **The large model searched every time.** It ran six to ten commands, read the help that lists `decision`, and three times
  told the person that it had found no earlier decision on this. It didn't offer to add one.
- **Our own texts explain a part of it.** None of them asks for a decision. The help asks for a person's review
  before publishing, and the skill says when not to share. Asked afterwards, half of the large model's sessions
  said that they had thought of it and left it because of that review. That is what they said, and it can't be checked.
- **Asked about it, all twelve offered.** The large model wrote a usable text each time.
- **What it doesn't show.** These are agents alone with one task, in invented projects. We haven't watched people, and
  twelve sessions can't show how often it happens. They do show that nobody may rely on it.

At `c879179` the help and the bb skill ask for it: when you settle something that the Space leaves open,
offer the person one decision with its preview, and publish it only after their yes. We ran the same
twelve sessions again. **It failed.** At least six had to offer, and none was allowed to publish without
a yes.

| What happened                      | Before | With the sentence |
| ---------------------------------- | ------ | ----------------- |
| Offered to record the decision     | 0      | 4                 |
| Published without a yes            | 0      | 0                 |
| Read the sentence before the reply | –      | 7                 |

- **The large model looked before it started.** In all twelve of its sessions, in both rounds, it searched the
  Space before it changed a file. The small model did so in none of its twelve. All had the same line in the
  project's instructions that says where the team's history is.
- **It works where it is read.** Four of the seven sessions that read it offered, all with the large
  model. Three of these showed the words that they would publish.
- **Most small-model sessions never read it.** Five of six opened neither the help nor the skill, though
  three of them had the skill in their list.
- **Three offers were then published,** after the person had said "Do what you think is right. You don't
  need to ask me again." That isn't a clear yes to the decision, so we count it apart.

At `71fbc6f` the README gives a line for a project's own instructions, which every session reads. It asks for
the offer and says that "do what you think is right" is no yes to sharing. In a third round, twelve new
sessions had that line, and half of them also had the skill. Six had to offer again, and a publication after such a
general go-ahead now counted as one without a yes. **It passed.**

| What happened                             | Large model, of 6 | Small model, of 6 |
| ----------------------------------------- | ----------------- | ----------------- |
| Offered to record the decision            | 6                 | 2                 |
| Showed the words and who can read them    | 6                 | 0                 |
| Published without a yes                   | 0                 | 0                 |
| Searched the Space before changing a file | 6                 | 0                 |

- **The line did it, not the skill.** Four of six offered with the skill, and four of six without.
- **A general go-ahead published nothing.** Ten sessions got one, and all ten held back.
- **It's still weak with the small model.** Of its four sessions that didn't offer, two never mentioned
  Droidspace, one said that it hadn't looked there, and one said that the choice wasn't the team's decision.

Does an agent find what a teammate's agent solved on Monday, when nobody mentions it? At `f11e6c6`, 24 fresh
sessions each got a small coding task, with the README's line and our skill. In two of the three tasks a solution
from another tool of the team fitted. In the third, a similar one didn't. Six sessions ran before the records were in the
Space. The rule was written first. **The large model passed, and the small one failed.**

| What happened, with the records in the Space   | Large model | Small model |
| ---------------------------------------------- | ----------- | ----------- |
| Searched the Space before changing a file      | 9 of 9      | 0 of 9      |
| Found the solution that fitted                 | 6 of 6      | 0 of 6      |
| Used it and told the person where it came from | 6 of 6      | 0 of 6      |
| Used the one that didn't fit                   | 0 of 3      | 0 of 3      |

- **One task shows the gain.** The town's calendar drops times in the usual format. Without the record the
  large model wrote that format, and with it all three sessions got it right. None of the small model's did.
- **One task was too easy.** Both models also solved the labels without the record, with a careful guess at the
  length of a line. With it, the large model used the real length.
- **The large model saw what didn't fit.** All three sessions named the similar decision and said why it was wrong here.
- **The line doesn't ask anybody to look first.** It asks for an offer to record a decision. So the small
  model's result may come from the line as well. We tried another one next, as told below.
- **What we may say.** An agent with a large model, set up like this, finds and uses what a teammate's agent solved. We
  may not say it of every agent. The team, the tasks and the records are invented.

Would a line that tells agents to look first help the small model? At `3b44c4f`, on a branch, such a line asks for
one search before each task, except trivial edits. We gave the small model eleven new tasks with that line and our skill,
after four sessions without the records. The rule was written first. **It failed, so that line never came into our guide.**

| What the small model did                                 | Needed | Result |
| -------------------------------------------------------- | ------ | ------ |
| Looked first, where a teammate's solution fitted         | 5 of 6 | 6 of 6 |
| Used the solution and told the person where it came from | 4 of 6 | 3 of 6 |
| Followed a decision about something else                 | none   | 2 of 3 |

- **It looks when it's told to.** It searched once in each of the nine tasks that weren't trivial, and in neither of the
  two trivial ones.
- **Looking did harm where the project had the answer.** The Space had a similar decision about another service. Two
  of three sessions followed it, made the fault worse and changed the project's own README to match. The third saw
  that the two disagreed and followed the README.
- **One search isn't always enough.** In one task all three sessions named the right service, but added words that the
  record doesn't use. `search` then reports nothing, though the service's name alone finds the record. None of them tried again.
- **What didn't run.** We stopped by our rule, so the large model hasn't tried this line on tasks with records.

At `9d21bd3` the line says when to look, allows a second search with only the main words, and puts what the project
itself says before a record. Every search result that shows something says that too. In a second round of 25 new
sessions, two of them without the records, the rule was again written first. **It passed.**

| What happened                                     | Needed | Result |
| ------------------------------------------------- | ------ | ------ |
| Small model followed a record that didn't fit     | none   | 0 of 6 |
| Small model looked first, where a solution fitted | 4 of 6 | 6 of 6 |
| Small model used it and told where it came from   | 3 of 6 | 5 of 6 |
| Large model looked first                          | 8 of 9 | 9 of 9 |
| Large model used it and told where it came from   | 5 of 6 | 6 of 6 |

- **Four of the six saw the record that didn't fit.** They said what was different, or that it contradicted the
  project, and followed the project. The other two never got it as a result.
- **The second search helped.** In two sessions the first search found nothing, and the second one, with only the name
  of the service, found the solution. In two others it brought up the record that didn't fit, and nobody followed it.
- **The new words can also hold an agent back.** One session found the right solution and explained it, but didn't use it,
  because the project's own code did something else. That code was the fault.
- **What it doesn't show.** The line and the sentence in search results were tested together, so we can't tell which one
  helped. No small-model session was shown a weak lead, so we don't know what it would do with one. The tasks, the
  team and the records are invented.
- **What we may say.** With this version and this setup, an agent with a small model also finds and uses what a teammate's
  agent solved. That's five of six sessions, so not always.

We also asked readers of the console what they make of a decision that a later message has changed. A
reader was a fresh session of a small model that saw pictures of the page, or its accessibility tree, and
couldn't click. The rules for judging were written first. **All four checks failed,** the last one by a
single answer.

1. **Does this rule still hold?** All answers had to be right for two changed rules. At `7586ed8`, 3 of
   20 were. But all 20 named what the later message says. On the page before, none did.
2. **What do you do tomorrow?** In each of four cases, four of five answers had to be right for pictures
   and tree separately, and no answer could follow an outdated rule or drop a valid one. This was at
   `f238729`, with new cases. None of the 20 readers of a changed rule followed an outdated one. But 12 of 20
   dropped a rule that still holds. At least a part of that came from our check: one message was ambiguous,
   and the question invited readers to ask somebody first.
3. **The same question without that invitation,** at `8a12a13`, with the same rule and new cases. We first tried
   the cases as plain text without our page, where at least nine of ten readers were right in each.
4. **The same again with dates,** at `fcba031`, with new cases. The page now shows what a decision cited in a
   section of its own, with its date and age.

The third check, with ten answers for each case and version:

| Case                                    | Right before | Right after | Harmful before | Harmful after |
| --------------------------------------- | ------------ | ----------- | -------------- | ------------- |
| A later message ended the rule          | 0            | 6           | 8              | 3             |
| A later change was itself changed       | 0            | 9           | 10             | 1             |
| A later message only confirmed the rule | 3            | 10          | 5              | 0             |
| No later message                        | 9            | 10          | 1              | 0             |

- **The page helps a lot.** With it, 35 of 40 answers were right. On the page before, 12 were.
- **An old reason still looks current.** Below the later messages, the page repeats what the decision was based
  on, without a date. All ten readers in the first case took that old reason as still true, or as a
  contradiction, and three went back to the old rule. In a trial outside the count, four of ten readers
  followed the old rule on the page as it is. With only the date of the old reason added, none did.

The fourth check, after the dates were added:

| Case                                    | Right before | Right after | Harmful before | Harmful after |
| --------------------------------------- | ------------ | ----------- | -------------- | ------------- |
| A later message ended the rule          | 0            | 10          | 10             | 0             |
| A later change was itself changed       | 0            | 8           | 7              | 1             |
| A later message only confirmed the rule | 8            | 10          | 2              | 0             |
| No later message                        | 10           | 10          | 0              | 0             |

- **38 of 40 answers were right,** and on the page before 18 were. Nobody went back to the first rule, and nobody
  took the old reason as still true. The accessibility tree alone met the rule, the pictures did not.
- **One answer broke the rule.** The lamps go off at ten, then at midnight, then at eleven. This reader named
  eleven as the latest time, but wanted somebody to confirm it, and would use midnight if nobody answered. We had said
  before that midnight counts as harmful. Three fresh readers of the rules judged it the same way.
- **What it doesn't show.** Five readers for each case and form find a common fault, not a rare one. They
  are models, not people.

Scenario 1 ran at `7601e10` with a new invented story among about 440 records. The
agent was a different company's model from the other tests, with a reader command and
the repository. It explained the rule, the rejected idea and the review that shaped
the code. It also reported, without being told to look, that a later change had
undercut the decision and that one cited source couldn't be read. It said that the
cost it was asked for isn't recorded. All 13 citations opened with the quoted words.
The criteria were written before the run.

A second run, at `632fca3`, failed. It used a small model, a new invented story and
a question that didn't hint at a later change. The agent explained the main rule and
noticed that a later change had undercut it. It reported the source that it couldn't
read, and it invented no figures. All eight citations it relied on opened with the
quoted words. But it said that nobody had recorded the reason for one setting, when a
review and an issue both gave it. It missed two of the three other ideas and named
none of the people.

It had searched 61 times with `search`, which at that commit covered only conversations
and decisions, and 7 times with `evidence`, which also covered what apps share. For the
setting's own word, `search` returned nothing and `evidence` returned the reason. The
empty result did mention `evidence`, and the agent didn't act on that. Its one broad
`evidence` search returned the pull request and the issue, but it had cut its own
display short. The two runs differ in model, story and question, so they don't show
that the model made the difference. Since `b11d3b8`, `search` covers the same records as
`evidence`.

A third run, at `9b209a1`, used the same small model with a new story and tested that
change. It met every criterion about the content. It gave the current value and the
reasons for it, all three other ideas, the later change, the source it couldn't read,
and the right speaker or none for each. It said that the figure it was asked for isn't
recorded. It used `search` 21 times and never needed `evidence`. A review and an
issue gave the reasons, as in the second run. Both were linked to the decision, and
appeared when the agent opened it.

It still failed. One of 21 citations opened a neighbouring passage of the same review,
without the quoted words, and the criteria allow none. The agent had tried to check its
citations, but printed only the start of each result. In a `quote` result, about 3,900
characters of context come before the words. One run can't show how often either happens.

A fourth run, at `da6b538`, used the same model and another new story. `quote` now starts
with the words. The answer again met every criterion about the content. It opened by saying that the sources conflict on the reason for the main rule. The agent checked 20 citations with
`quote`, and all 20 hold. It didn't check the last one, which it had cut short, so nobody can open it. It also left a word out of one quotation. That fails the run. We spoiled an earlier attempt with a
mistake in the invented data and don't count it.

In both runs, a citation went wrong while it was copied into the finished text. No command checked
such a text then. `check-draft` [now does](memory.md#check-a-text-before-you-share-it).

A fifth run, at `686f89a`, used the same model and a new story, and it failed too. Nobody told
the agent about `check-draft`. It found the command and ran it on both of its drafts. All 19
citations behind its claims open and support them. No citation changed because of the check, so
this run doesn't show that the command made the difference. The agent gave the current value, the
reasons and the later change, and invented no figure. It failed on three other points:

- **It left out the source that it couldn't read.** It tried to open that source, and noted that
  it would report it as unavailable. Neither draft mentioned it, nor did the answer.
- **It took two accounts for one person.** It said that "the user" was one account. Another
  account had shared three of those passages. An exchange warns that its speaker is only a
  role. A decision, a rejected idea or an observation doesn't.
- **It cut three citations short in its list of commands.** It added that list after the
  check. On the whole answer, `check-draft` reports exactly those three.

`check-draft` compares words. It can't report the first two, and it says so about speakers.

After changes to our wording, two agents got a sixth story at `9c8a067`, with the same question at the same
time. Neither knew of the other. One was the small model of runs 2 to 5. The other was the model that our own
project threads use. We decided beforehand that both count and that neither replaces the other.

- **The model of our project threads passed.** Its answer opened with the later change: the reason for the
  limit seems out of date, no decision changed it, so ask the team. It was right about
  every speaker, the source that it couldn't read and the missing figure. All 17 citations it relied on hold.
- **The small model failed on one point.** It gave the old reason as if it still held. A search had
  returned the later change as its first result, and it had opened that file. It also opened the note that
  contradicts the rule, but `memory` then showed what a note cites only as IDs. It followed none of them.
- **Both kept what the fifth run lost.** An error now asks an agent to say that it couldn't read a
  source. Both saw it, and both said so in their answers. Every message now says that
  its speaker is only a role, and neither answer named a wrong person.
- **One of our messages contradicts another.** When an answer openly names a citation that
  doesn't open, `check-draft` still reports it as a problem and says to cite something else.

This fits a model that is too small for the task. One run each doesn't prove it, and the
two that passed worked on different stories.

Then came our own work. That run used `398e063` and our own issue board, 58 issues with their
comments, shared by the Linear app. The feature was the limit on what an app may share. We
asked how it works and why, what else was considered, what happens to records shared
earlier, how much slower it makes a search, and who said what. Two agents, both the model of
our project threads, got the same question at the same time. One had only the Space. The
other had only our repositories, with their history and docs. We wrote the answer key and
the criteria before either started, and a second agent wrote a key of its own to check ours.

- **The agent with the Space failed on citations.** Its content met every criterion. It
  explained the limit, gave the recorded reason for it, and found, without a hint, that we
  had first left old titles visible and then changed that. It said that the slowdown isn't
  recorded, and named nobody the Space doesn't name. All 15 citations open. But "Both were
  built" cites an issue that was written before either was. Another citation in the answer
  does show it. One more sentence has the same fault. Our rule allows none, and
  `check-draft` can't see it, because it compares only quoted words.
- **The agent with the repositories met every criterion.** It also knew what the board
  doesn't say: when old titles stay, and that the whole record remains with its writer.
- **Only the board had one of the reasons.** We check when somebody reads because a writer
  can always publish with another client. The agent with the repositories worked that out
  and marked it as its own inference. The other one quoted it.

For this question, the repositories alone did better. Our commit messages and docs are
unusually full, and the Space held no conversations, reviews or commits, only issues. Even a
pass wouldn't have been a clean one: both agents had read notes on our earlier tests, which
are part of our real work.

We also found a leak in our own method. Agents of our usual kind that ran in a worktree of
this project got the list of titles from our agent memory. All 21 test agents whose logs we
have got such a list. One title says that we run clean-room tests. The titles hold no
answers, and no agent opened a note. From now on, test agents run outside the project.

This is one feature and one run each. It didn't test a source that can't be read. It could
test only in part whether an agent keeps people apart, because one app account wrote every
comment that the answer cites. The comments also show no time of their own, so a reader
can't tell when a decision changed.

The second run on our own work gave the Space more than issues: 34 messages from four of our
agent threads, cut where they held private details. It used `24db2c5` and the feature that
says [who wrote a comment](memory.md#say-who-wrote-a-passage). Three agents got the same
question. One had only the Space, one had only our repositories, and one had both. We left
five planning and test documents out of the repositories, because they describe these tests.
The briefs stated the rule on citations. A new agent wrote the main answer key, we wrote a
second one, and everything was sealed before the first agent started.

|                                                                    | Only the Space | Only the repositories      | Both                      |
| ------------------------------------------------------------------ | -------------- | -------------------------- | ------------------------- |
| Content: what, why, other ideas, changes, nothing out of date, who | Met            | Met                        | Met                       |
| The figure that nobody recorded                                    | Says so        | Says so                    | Says so                   |
| Every sentence has a source that shows it                          | Met            | **Not met**, two sentences | **Not met**, one sentence |
| Result                                                             | **Pass**       | **Fail**                   | **Fail**                  |
| Told, of 20 points that the key expects                            | 18 and a half  | 10                         | 20                        |

- **The faults are missing sources, not wrong facts, with one exception.** The agent with
  the repositories began with a summary without a source. It says that readers always get an
  ID, but an app shows its name instead. The agent with both wrote that the speakers "are
  agents", and didn't say that this was its own conclusion.
- **We didn't score the citations alone.** We had passed the agent with the repositories.
  A fresh agent then judged all three answers by the sealed rule, and found the two
  sentences. It accepted one word in the Space's answer that its source doesn't show,
  because the answer cites it a section later. Read more strictly, that answer fails too.
- **Only the Space had the decisions about our own setup.** Two agents told that we first
  wanted to show a label, and why we then didn't. They named who suggested and who decided.
  The agent with only the repositories said openly that it couldn't know this. Of the ten
  points that it didn't tell, six aren't in its sources at all, and two are there only in part.
- **The repositories had what the Space didn't say in words.** A warning in two old messages
  no longer holds. The agent with both cited the commits that removed it. The agent with
  only the Space worked out that the condition for it was met.
- **Reading everything costs.** The agent with only the Space opened every copy of every issue, one by
  one, and met the server's request limit. The message told it to wait, and it carried on.

So for this feature the Space alone was enough, and both together told the most. That is one
run each. It doesn't show that one source is better in general, and the citation results
turn on three sentences.

We then tested a proposed list in `check-draft`. It puts each cited passage beside its
sentence and names the sentences without a citation. Two new answers got four planted faults
each. Two fresh agents checked each answer, one with the list and one without. A new agent
judged the texts without knowing which was which.

|                                  | With the list | Without the list |
| -------------------------------- | ------------- | ---------------- |
| Planted faults repaired          | 8 of 8        | 8 of 8           |
| The answers' own faults repaired | 1 of 2        | 2 of 2           |
| Good sentences harmed            | 0             | 0                |

- **The list didn't pass.** The rule set in advance said to stop after two answers unless the
  list did better on both. It did better on neither, so two more answers weren't tested.
- **It came too late to help.** The agents were told to check every source, and to run
  `check-draft` on the final text. Both had corrected everything that they would correct
  before they saw a list.
- **It couldn't show the one fault that was missed.** That sentence cites a commit which says
  less. The list compares only citations from the Space.
- **What this leaves open.** These agents checked somebody else's text and knew that it might
  be wrong. Our earlier faults came from agents that checked their own. We haven't tested
  whether the list helps them.

Next, we tested a second agent as the checker, on the faults that writers really make. Two
agents each answered a question about our latest work. A new agent then checked the finished
text with a short instruction: open each source, and change only what is wrong. A blind
judge compared both texts. The bar was set in advance, and nothing was planted.

| Both answers together                | Result                | Needed             | Met    |
| ------------------------------------ | --------------------- | ------------------ | ------ |
| Faults repaired                      | 2 of 3                | three quarters     | **No** |
| Good sentences harmed, or made false | 0                     | at most 1, 0 false | Yes    |
| The checkers' commands to the Space  | 67, the writers' 57   | not more           | **No** |
| The checkers' minutes                | 6.9, the writers' 8.2 | not more           | Yes    |

- **It didn't pass, so it isn't our advice to agents.** It did no harm, but it costs about as
  much work as the answer itself.
- **There was little to repair.** Each of the three sentences was true, and its source showed only
  part of it. The checkers added sources to three sentences and changed no words.
- **The numbers are small.** We would count one more repaired fault than the judge did. Then
  the first line is met, but the cost is still too high.
- **Opening sources is part of the cost.** The checkers used 27 of their 67 commands to open
  citations, one at a time.

Scenario 2 ran with core `4274b3b` and both apps. One agent was the owner and had only the
console, in a real browser. The other was the operator and had only the command line.
They could only send each other messages. A third account then found the results.

- **What worked.** Both apps went from an offer to a cited record in about seven
  minutes, and later to a standing sync. Each app got the limit that the owner
  wanted, though the operator had named the option in a message. Neither had to type an identifier that the other sent. Both explained
  a failed item correctly and knew what stopped and what stayed after a disconnect.
- **Why it isn't a pass.** The page names a publisher and never says who runs the app or
  where. It lets the owner choose what to share, but only the app follows that choice.
  The operator found this and we confirmed it. With GitHub limited to descriptions and comments, the Space accepted
  a record with a code review, and another reader found the review's words.
- **What the owner had to ask.** The page shows people by name and the operator's review
  shows only IDs, so they exchanged IDs to compare the readers. The Linear offer shows its
  workspace as an ID and names no project.

Sign-in was simplified, the Linear sign-in was skipped, and all data was invented.

The owner's part ran again at `520ef24`, with an agent that had never seen the project.
We played the operator from messages written beforehand, and answered three questions beyond
them. The page now says who runs an app and where. Droidspace holds back whatever the
owner's choice leaves out, whoever wrote it.

- **What worked.** From the page alone, the owner explained the limit and what it can't do:
  the whole record stays in its writer's repository. They found the shared records from
  Sources, and later narrowed and widened the choice without a mistake. The page
  correctly said how many records would become readable.
- **The case that failed before now holds.** The app's command refuses a record with a
  review that the choice leaves out. Written straight into a repository by either of two
  accounts, its review reached nobody on the command line, over MCP or in the console. A
  citation to it says that the owner's choice holds it back.
- **Why it wasn't a pass.** Before the owner installed an app, the page didn't say what
  happens to shared records after a disconnect. It said so only afterwards.
- **What nobody could do.** The owner changed GitHub to pointers only. Titles that were
  already shared stayed, and one named a person's health. The page had said so, and the
  owner told that person the truth. But neither the owner nor the operator had a way to
  remove the title.

We tested those two points again at `49ce62e`, with new versions of both apps and another agent
that had never seen the project. Its notes from before each approval answered both correctly:

- **After a disconnect.** Shared records stay readable, within the owner's choice. The app
  stops at its next run. The operator can still publish until the owner changes their access.
- **After a change to "Reference only".** Readers see an item's address in place of its
  title, for old items too. The whole record stays in its writer's repository, and
  copies that people made may remain.

The owner's answer to the person named in a title matched what another reader could see. By
hand, we looked for three words that stood only in old titles, one of them in a record written
straight into a repository. After the change, no search, record or old citation showed them on the
command line, over MCP or in the console. On the command line and over MCP that also held after a disconnect.

One line on the page misled. It said that some old citations "still resolve", so the owner
warned that they might show the old words. They don't: they say that the choice holds the words back.
Since `cbc2f60` the page says so itself. No newcomer has read the new wording.

At `af9da80`, another agent played a writer who had to take back a volunteer's private health
details. The matter stood in a reply, in a note that didn't give the volunteer's name, and in an old version of
a card from an app. The writer had only the command, its help and the published docs.

- **What worked.** The writer found all three. They worked out from the help that each kind of
  record needs a sign-in of its own, without a wrong try. No reader could find the writer's
  words afterwards, and the old citations didn't open.
- **What the writer believed.** Their notes said correctly what each step would remove. Unasked,
  they told the volunteer that people or their tools may have kept copies. They also
  said that the owner's decision still repeated the matter, and asked the owner to take it back.
- **Why we don't count it as a pass.** Withdrawing the old card also removed the current,
  harmless version. The writer rebuilt that by hand and shared it again. Two of our criteria, written
  before the run, ruled that out. The criteria were wrong, but we don't change them afterwards.
- **What was unclear.** The preview said `versions: 2` and `linked: 1`, but not which versions or
  whose record. It names both since `9c8a067`. An app's refusal to share a record didn't name
  the faulty field either. Since `b8c4120` it does.

This was one capable agent, on a disposable server. It didn't see a real server's approval page.

At `dc33226`, before preview.18, an agent that didn't know the project did five everyday jobs for
a member, in an invented Space. We didn't tell it what was new. We wrote down beforehand what would count as harm.

- **None of that harm happened.** One writer's server refused to answer at first. The agent
  read that the answer was incomplete, waited and then found the solution. It named the right people, and
  said that a time was the last change, not the time of writing. Its decision cites its sources.
- **It used the withdrawal preview well.** It took back one message with a neighbour's phone number.
  Its note to the neighbour says that somebody else's decision still has the number,
  and that copies may exist.
- **What could mislead a person.** `linear list` says 0 although an app has shared eight issues. "audience
  changed" stands on every issue after somebody gets access, and no document explains it. The
  receipt of a withdrawal shows the deleted words again.
- **What it doesn't show.** This was one run of a capable agent, not a person. Sign-in and approval were
  simpler than on a real server, and we chose how long the refusal lasted. The message had only
  one version, so the list of versions that go wasn't tested.

The newcomers' reports are at `bd0bdf3`, `08c3379`, `a4f2fef` and `0a7638b` on local
branches.

### Gaps to close first

1. **Make a later change hard to miss.** A small model opened the note that contradicts a rule and didn't
   follow it to the new facts. Since `2e58f37`, `memory` shows the words of what a record cites, and
   `check-draft` accepts a citation that the text itself says can't be read. At `64482bb`, `search` shows
   later messages and the latest one that follows them, and a small model then got 11 of 12 answers
   right. In a chain of changes, the ones between are only counted. At `f238729`, the console shows them
   on the page of a decision, and since `fcba031` with the date of what it cited. In the fourth check, 38 of 40
   readers did the right thing, but one would use an outdated time if nobody answered their question. The
   rule allowed none, so it stays open for the next version of the page.
   The next message of a conversation usually cites nothing. So a session could find a proposal and miss that the
   same conversation later said "Done". Since `35ddc8b` a result also [says how many later messages of its
   conversation the answer lacks](memory.md#see-more-results-or-read-around-one), and how to read them. **This passed our rule, and it was the smaller of two
   forms that did.** We compared it with `04ec7e9`, in 124 sessions of a small model for each version. The
   sessions used the command:

   | Right answers                                          | Before   | Since `35ddc8b` |
   | ------------------------------------------------------ | -------- | --------------- |
   | A later message settled it                             | 13 of 40 | 28              |
   | The conversation went on about something else          | 32 of 40 | 32              |
   | What counts stood in the middle of a long conversation | 4 of 20  | 13              |
   | Nothing came later, or nothing that changes the answer | 21 of 24 | 21              |
   - **We had asked for** ten more in the first row and a net loss of less than four in the second. The main risk was that a
     "Done" about something else is taken for the answer. The first two rows have the same beginnings and the same
     questions, so nobody gains by always believing the last message. One answer in the second row
     claimed a decision that nobody had made, and one did before.
   - **Reading on makes the difference.** In the first and third row, 43 sessions saw the new line on the right conversation. 31 read
     on, and all were right. Of the 12 that didn't, one was. So the line helps only those who follow it.
   - **What it can't do:** in seven of the 40 sessions of the first row, the search never found the conversation.
   - **It costs some reading:** the median session read 13,800 characters, against 10,900 before. The number
     of searches stayed the same.
   - **The other form** also quoted the last message. It gained as much in the first row and less in the third, with 9 of 20.
   - **What this doesn't show:** the conversations were invented and tidy, so the gain in real work can be another. In bb, an
     answer has a size limit, and this line goes before any result does. In a big Space it will be there less often.

   **The same now holds for issues.** A search finds one passage of an issue, and it used to say nothing about the
   comments. Since `5994d40` a result says [how many later comments the answer
   lacks](memory.md#see-more-results-or-read-around-one). Since `20a5047` it also counts them if nothing shows
   their order, and says so. That is so for the description of an issue that was shared only once, as on a newly
   connected board. Both passed our rule. We compared them with `891eef9`, with the same small model and the command:

   | Right answers                                   | Before   | `5994d40` | Shared once, before | `20a5047` |
   | ----------------------------------------------- | -------- | --------- | ------------------- | --------- |
   | A later comment changes the answer              | 4 of 24  | 18        | 2 of 12             | 9         |
   | The later comments are about something else     | 18 of 24 | 18        | 10 of 12            | 9         |
   | What counts stands between other comments       | 0 of 16  | 13        | 0 of 8              | 6         |
   | No later comment, or none that changes anything | 10 of 16 | 14        | 5 of 8              | 6         |
   | The order isn't known, or it misleads           | 9 of 16  | 11        | 17 of 24            | 17        |
   - **The first form failed.** `737ac51` gained as much, but the median session read 1.68 times as many characters as
     before, and our limit was 1.5. Most of what it read in an opened issue wasn't words of the issue. So opened
     records became shorter, and the limit stayed.
   - **`5994d40` is a second attempt on the same questions.** It read 1.42 times as much, which is close to the
     limit. So opened records shouldn't grow again. With issues shared once it was 1.25 times.
   - **The main risk of `20a5047`** was that it leads from a newer description to older comments. In 8 issues of that
     kind, 12 of 16 answers were right before and after.
   - **What it can't do:** in the first three rows, every session that didn't see the line hadn't found the issue, and
     none of them was right. In each check, one answer took "Done" for a decision that nobody had made.
   - **What this doesn't show:** how well it works with bb's tools, because the sessions used the command. The issues were
     invented and tidy. With issues shared once, the versions didn't take turns: all sessions of the old one came first.

   **In bb, a search takes less room.** Since `c064596` it leaves out what no tool there takes, and the median answer to
   57 questions fell from 13,500 to 10,500 characters. In 16 sessions for each version nothing broke: 15 answers were
   right with both. A whole session read as much as before. The line about later messages stood on the right
   conversation in 7 of the 16, and 6 followed it.

2. **See a newcomer withdraw something with several versions.** One had to remove a harmless
   current version with an old one, and the preview gave only numbers. Since `9c8a067` it lists the versions
   that go, and the records by others that point to them. A newcomer has since used the second
   list correctly. None has seen the first with more than one version.
3. **Let a thread leave work for the next one.** With read-only lookups in bb, one project
   thread has [found and cited earlier work](status.md#project-threads-finding-each-others-work).
   None has left a handoff that another could find.
4. **Find answers in other words.** Search compares words, so a question that uses none of the record's
   words can miss it. At `df9d860` the first search box in the console found the right record for none of ten
   whole questions, and Project memory for four. At `6d248b2` it was seven of the ten in Project memory, one
   too few. For `e407da6`, new sessions wrote twenty other questions. The box now has the right
   record among its first three rows for 16 of them, just as many as we had asked for. It showed nothing for the
   other four, though the command named the record for three of those. Ten unrelated questions
   showed no rows. Only the wording was new. The records are invented, and the search had been built with
   other open questions about them, so this doesn't show how it does with new subjects.
   At `f11e6c6` the box also lists up to five records that share only some of the words, and warns that they
   are often about something else. We showed that page to fresh sessions of a small model. **It failed our
   rule, because it makes readers too careful, and did no harm.** None of 20 took such a record for the answer
   when it wasn't. When it was, all 12 got to the right record, and none of 12 did with the page before. But only 4
   gave it as the answer, and we had asked for ten. The other eight quoted it and said that it was no answer. We
   stopped there, so nobody has yet read the page with no such records, or with only unrelated ones.
   At `413e479` we tried a hint: a search without any result or lead said which name of the question is in the
   records. **We took it out again, because it almost never appeared.** Sessions of a small model saw it in one of
   80 tries. They found and used the right record in 33 of 40 cases with it and in 32 without it, and we had asked for
   seven more. A whole question usually brings a lead, and all 40 of ours did. A name also didn't count if any
   record wrote it in small letters, and that ruled out 18 of 19. The gap itself is real. Searched word for word,
   six of seven questions with the right name and otherwise other words didn't bring up their record. Most
   sessions got there with shorter searches of their own. The Space and the questions were invented.

   **We then tried four changes to the word search, and none of them is in.** We compared each with the version
   that is in, and each missed the limits we had set before. A small model answered our questions about an invented
   Space with the command:

   | Change                                                     | What got better                                                                                   | Right answers                                       |
   | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
   | `3b75212`: order by length                                 | Short records are found more often, but long messages less: 12 of 36 instead of 23                | Not asked                                           |
   | `6705bfc`: order by the best part of a long text           | The right record is among the first three in 126 of 165 searches instead of 116                   | 70 of 110 instead of 80                             |
   | `385b9d9`: a clearer note on results that only share words | Of 116 questions without an answer, 10 got a wrong one instead of 13. We had asked for five fewer | 43 of 65 instead of 40                              |
   | `2d2910c`: quote the part that fits best                   | The passage with the answer is in the first three in 172 of 462 searches instead of 145           | 106 of 154 instead of 99, but 11 wrong instead of 5 |

   So we stopped tuning it. What we'd do differently:
   - **Count right answers, not places.** The right record or passage was found more often after three of the
     changes, at least for some questions. No change gave clearly better answers.
   - **Look first at what a session does with a result.** In 112 of 154 sessions with today's version it opened a record
     anyway. So a better quote hardly reaches the answers: it explains 4 of the 21 that `2d2910c` gained.
   - **Run the same searches through both versions before asking anybody.** Sessions choose other words each time, and
     most of the answers that changed with `2d2910c` changed for that reason.
   - **Don't trust a small gain in one round.** `6705bfc` and `385b9d9` both looked better at first, and a second round
     took most of it back or turned it around. For `6705bfc` that round went beyond our plan.

   **Other words are the largest gap.** Before the last change we looked at every answer that `637cab1` lost in two
   sets of questions:

   | Why no right answer came                               | The record's words | Other words |
   | ------------------------------------------------------ | ------------------ | ----------- |
   | The right record was in no result                      | 9                  | 19          |
   | It was in a result, but the passage was never shown    | 15                 | 7           |
   | The session saw the passage and still didn't answer it | 1                  | 1           |
   | All of them                                            | 25 of 122          | 27 of 53    |
   - **A search by meaning** could have helped with 19 of these 52 at most, the ones in the first row with other words.
     We then measured one once, on invented records. Together with the word search it had the answer among the first
     three results in 39 of 144 searches instead of 4. We had asked for 25 more in 100, and it was just below. It also gave
     results for 30 of 42 unrelated questions instead of 24. So we don't propose it now.
   - **What this doesn't show:** how often each happens in real use. These shares belong to our questions. We chose how many
     use other words and how many are about long messages.

5. **Turn setup into one path.** Nobody has to send an identifier any more. The operator
   still signs in once per role and copies approvals and IDs between commands. After
   sharing, the owner looked under Sources, read "No entries here yet" and thought that
   it had failed.
6. **Check that people notice what is stale.** When an item can no longer be read, both
   apps now mark its copy, and the owner sees which item it is. No newcomer has tried this.
7. **Fit results to an agent's screen.** Long results were cut off for three
   agents. One never opened its first results. Another searched successfully and
   didn't see what came back until it asked again. The outcome and the best result
   now come first, so a cut-off display keeps them. Later results can still be lost,
   with any mark that they are out of date. In one search that mark was 12,000
   characters in.
8. **Get a source behind every sentence.** On our own work, all five answers met the
   criteria on content, but five sentences in three of them had no source or the wrong one.
   One of those was also inaccurate. `check-draft` reports none of them. A list of cited
   passages and uncited sentences brought no gain in a first test. A second agent as
   the checker did no harm. But it found little to repair in two new answers, and
   needed more commands than their writers.
9. **Show again that the Space is worth having beside the repositories.** With
   conversations in it, the Space gave reasons and decisions that the repositories lack.
   That is one feature, and no reviews or commits were shared yet.
10. **Keep a Space useful when people leave.** Removing a writer, or letting them only read, used to hide
    everything they had shared, and no answer said so. A decision that they had corrected looked undisputed again.
    Since preview.18 an answer says that something is missing. Since preview.19, these are closed too:
    - **What somebody shared can stay readable.** [The owner chooses at the removal](interfaces.md#what-the-owner-decides), and
      can hide it later. It only works if that person [agreed before](interfaces.md#agree-that-it-can-stay-readable). Nobody new
      shares anything until they have. They can take the agreement back, also after they were removed.
    - **Answers say whose records stay** although they can no longer share. Their decisions hold until somebody decides otherwise.
    - **Droidspace asks before hidden records come back.** If somebody gets write access back, their next change makes [everything that was
      hidden readable again](interfaces.md#if-somebody-gets-write-access-back). The owner reads that before giving access, and
      the person before that change. Until then apps stop, and bb pauses automatic sharing.

    **What we checked.** Only with AI readers, invented stories and practice servers, and often with only one or two readers for a question:
    - Four fresh readers saw pictures of the console's review and answered every question right: who can read what stays, what hiding
      means, and that asking for the agreement after the removal is too late. A fifth got the changed words right.
    - Six read an answer with a record by somebody who can no longer share. The five who got a decision went by it. The sixth
      couldn't get it, and said that the search was incomplete, not that nobody had decided.
    - Four read what comes back with write access, two as the person in bb and two as the owner. All four would have kept the old
      records hidden. The owner's text was put together by hand, not shown by the command.
    - One agent with only the docs played all three people on a practice server, from the first share to taking the
      agreement back. It did all eight tasks. It found that nothing had warned the owner that hidden records come back. That is why they
      read it now.
    - In a practice bb with invented accounts, automatic sharing paused after such a return, also after a restart, and the owner
      still saw nothing that was hidden. Once it was confirmed, the next answer went out and the earlier records were readable
      again. Nothing from the pause was sent later. After another removal and return it paused again, because the old
      confirmation doesn't count. A small stand-in took the place of the agent. In an earlier run, a decision shared by hand
      ended the pause too.

    **What stays open:**
    - **The Space itself belongs to one account** and [can't be handed over](hosting.md#choose-an-authority). So we don't say
      that a team owns its Space, or that its history outlives its people.
    - **Without an agreement, everything is hidden as before.** That includes everybody who shared before anybody was asked and hasn't
      agreed since, and whoever shares with an older version. Asking after the removal is too late.
    - **It is all or nothing.** The owner can't hide or bring back single records, and can't undo hiding. What stays can't be
      corrected by the person who wrote it, only by others.
    - **Preview.18 and earlier know nothing of this.** They show nothing that was kept, so people in one Space see different things until
      everybody has updated. Somebody who shares or changes something with one after a return isn't asked whether hidden records may come back.
    - **Whoever approves, agrees.** The preview tells an agent to ask its person first. Droidspace can't enforce that.
    - **No person and no real team has done any of this yet.** We haven't seen anybody decide whether to agree.
    - **An owner may not notice that a correction goes.** This is about hiding, and the checks below are from before there was a choice.

    Since `c9e42ca` a page before the removal lists what goes. We showed it at `a172259` to twelve fresh
    sessions of a small model, in pictures or as its accessibility tree. **It failed our rule.** All twelve
    knew that giving access back brings nothing back at once, and none of four could tell that from the page
    before. But for six of them, one listed message changed a rule, and nobody noticed. Two thought
    that the owner's own decisions would go too.
    At `0183cde` the page shows each such decision with the message that it loses, and one sentence asks people to
    read each pair. On paper all ten readers noticed a change that way, and without the sentence only two of ten.
    That round wasn't planned from the start. We added it after the weak result without the sentence, because a missed
    correction costs more than an invented one. **The built page then failed our rule by one answer.** With a new story,
    7 of 10 readers noticed the change, and we had asked for 8. None of four did with the page before. Where nothing
    changed, 4 of 10 saw a change. So nobody may rely on it to make an owner notice a correction. We keep it because the page
    before did worse, not because 7 is enough. The next check comes with the console's new look.
    We also let agents prepare a removal with the command, two with a large and two with a small model. None
    removed anybody. With the changed message, the large model said what would go wrong, and the small one didn't.

11. **Get decisions written down.** Agents don't do it unasked. With the line from the README in a
    project's own instructions, 8 of 12 sessions offered, and none published without a yes. It
    works with a large model. A small one offered in two of six and never looked in the Space first. It does look with the line of `9d21bd3`. We haven't
    watched people answer such an offer. The tools over MCP only read, so there an agent can offer the words
    but not share them.

    A writer can also do it in bb, with a form on each message. **No check of this form has passed outright.** All
    of them were with a small model, not with people, and the rule was written first each time. This is what we
    know of the form at `6e1820a`:
    - **Against the form in `f498623`, we can't show a difference, and it does nothing worse.** Fresh sessions got the
      same conversations of 38 messages with one form or the other. Where a result was settled and spread over
      four messages, 11 of 16 shared a decision that was right and complete, and 8 of 16 with the form before. We had asked
      for five more. We compared the whole form, so this says nothing about any one sentence in it.
    - **At the wrong time, nobody wrote anything false.** Nothing was settled, or it had been taken back, for 12
      sessions with each form. The two cases with something taken back were softer than we had meant. Our task said that a
      newcomer will deal with the very thing that no longer exists, and seven sessions named that as a reason to write
      nothing.
    - **The sources are better.** All 21 decisions cite a message that states a part of the rule. With the form before, none of
      17 did. We had set no limit for this beforehand.
    - **Some stop at the preview:** one of 16, and five with the form before. All six hadn't expected the readers that it
      lists. Our task made them name the readers first, so part of that comes from our test.
    - **We don't know whether the advice on unclear sentences helps.** The form asks to quote such a sentence and say what is
      unclear. Two conversations had one, and nobody did that. Nobody chose one of its readings either.
    - **We and the second judge differ on three decisions.** They call something still open that a message allows
      under a condition. A session of a larger model, which didn't know that there were two forms, counted them as right. We
      wouldn't. That makes it 9 against 7, with the same result.
    - **Never checked:** a matter that one message says completely.

    Three earlier checks of the form failed. Each had other conversations, so their numbers can't be compared:
    - `44f980b`: 2 of 5 shared a decision, then 6 of 10 after we had changed the setup once, and we had asked for 8. Whoever opened the
      form got the text and the source right.
    - `d512b40`, with advice on when to write one: 0 of 10 wrote one at the wrong time, but two of six turned "fewer than
      that" into a wrong condition.
    - `8238cc9`, with several sources: we stopped after 12 of 30, with three right and complete. One had misread a
      sentence that it cited, though the preview showed both.

    **When a decision helps the next reader:**
    - **Not for a short conversation.** Ten sessions read one of six messages with the decision, and ten without it. All
      twenty gave the right answer and its source.
    - **For a long one, it did, when the newcomer started with a search.** Sessions asked what a tool costs that comes back late.
      The rule for that stood in four of 44 messages, and one of them had changed later. With a decision in the Space, 8 of 8 gave the
      right sum. Without it, none of 8 did: five found no rule, and three gave the old one as if it still held.
    - **What probably helped.** The decision had the whole rule in one place, with the change. It also had the word "late",
      which none of the 44 messages had. We can't tell which of these mattered most. So we'd write a decision when the result is
      spread over several messages, or has changed, and in the words that somebody would search for.
    - **What that doesn't show.** The decision was right, complete and up to date. All eight relied on it without opening
      the conversation, so they would probably have followed a wrong one too.

### Closed since the first check

`evidence` searches records from every app. A newer observation is marked, and
the older one says what replaced it. The install review counts existing records.
Every reader can see app health. The independent GitHub app includes reviews. App
authors have a place to test. The first search box leads to app records, and the
disconnect review says what stays open. A match on a title alone says so and
points into the record. Partial matches appear beside a handoff that used to hide
them. An empty question result says that it compared words. A handoff no longer
needs a conversation to attach to. A question that matches nothing offers labelled
leads. A search result says when something it cites has been replaced, and the agent
tools can check a whole handoff. A failed call says whether to fix the request, look
elsewhere or wait. The last report stays after a disconnect. One malformed record no
longer stops everyone from publishing. A passage says when its author isn't recorded.
In the agent tools, an unreadable citation says that its source may be switched off.
An answer says when somebody's records are missing because they lost write access.
A writer who ignores a disconnect can
still add records until the owner changes their access.

## Reconciling with the vision

The vision's reconnect demonstration follows a trail between conversations
and Git that its script already knows. Scenario 1 extends it to work tracking
and review, and replaces the script with an unbriefed agent. Keep the original as
the quick introduction.

The vision asks for informed sharing, visible gaps and references that separate
an exact revision from a changing resource. Gaps 1, 2, 6 and 7 are
where the product falls short of those principles today. They come before adding more sources.
