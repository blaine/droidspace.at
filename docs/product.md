# Product brief

A team should be able to ask why its software is the way it is and get an
answer it can check. The evidence sits in issue trackers, code review, chat
and agent conversations. We bring the parts a team chooses into one private
Space the team owns, where people and agents can follow it.

This brief covers who that serves, what they can do and how we know it works.
The [roadmap](roadmap.md) covers order and ownership. The
[vision](../VISION.md) holds the principles, and they apply here unchanged.
The wider system has no name yet. Droidspace is its first app and, for now,
the place where a team manages the others.

**Shipped** below means available in the developer preview. **Tested
prototype** means it passes with synthetic data and has not been used for a
team's work. **Planned** means it does not exist.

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

| Outcome                                                                                        | Today                                                                                                                      |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Share agent conversations from a chosen bb section and follow a teammate's                     | Shipped                                                                                                                    |
| Record a decision that cites exact messages, link it to a commit and trace a line of code back | Shipped                                                                                                                    |
| Read a Space from another agent through read-only MCP tools                                    | Shipped. A newcomer connected a client to a practice Space from the docs. A real Space also needs a CLI sign-in.           |
| Offer, install, report on and disconnect an independent app                                    | Tested prototype. A newcomer did it from the docs.                                                                         |
| Connect a Linear project through a separate app, or share one issue                            | Tested prototype. Ran once against live Linear, in a disposable Space.                                                     |
| Bring GitHub issues, pull requests, reviews and commits through a separate app                 | Tested prototype, against simulated GitHub responses. Discussions need the built-in importer.                              |
| Search across tools by meaning through a shared feed                                           | Tested prototype with real test messages. Records from the real apps reach the feed, but haven't been searched by meaning. |
| Contribute conversations from agent tools other than bb                                        | Planned                                                                                                                    |
| A fresh agent explains a feature from the Space, with citations                                | One pass and four fails, each with a different invented feature, in a practice Space. Not yet run on real work.            |

## How it should feel

**Owner.** "I know what I'm agreeing to." Before approving an app, the owner
sees who runs it, what it will share, who can read it and which records
already in the Space will become searchable. Afterwards they see the last
success, anything waiting and what to do about a failure. Stopping an app is
one decision, with a plain account of what remains.

**Operator.** "I connected it once and I can tell it's working." They sign in
at the app, choose a narrow scope and preview the real material and its
readers. Later they can pause, resume, upgrade and recover without rereading
a guide or copying long identifiers between commands. The app reports its own
trouble. Silence never looks like success.

**Reader.** "I asked a question and got evidence." They use their own words.
Results say who said it, where, when and at which revision. If the source
changed later, the result says so. An empty answer says what was searched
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

Almost everything here used synthetic data. There are two exceptions: one
[live Linear run](status.md#live-linear-run) into a disposable Space, and one
[real question](status.md#project-threads-finding-each-others-work) answered from the
team's own Space.

| Scenario       | Standing                                                                                                                                          | Main gap                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 1. Reconstruct | One pass and four fails with synthetic data. The last left out a source that it couldn't read, and took two accounts for one person.              | Keep what the agent found in what it writes, repeat with a new feature, then use sources the team approves |
| 2. Install     | Two unbriefed agents, owner and operator, got both apps working. The one criterion that the owner's part then missed is now met by a third owner. | No single run met every criterion. No person has tried it.                                                 |
| 3. Keep up     | Tested against simulated responses, and once against live Linear                                                                                  | A real source over time                                                                                    |
| 4. Build       | Met by two newcomers, the second with the app guide                                                                                               | One agent played every role                                                                                |
| 5. Continue    | Three unbriefed agents passed, among 439 records                                                                                                  | A handoff that a real project thread left                                                                  |
| 6. Access      | Removal and separate grants are tested                                                                                                            | The shared feed serves one reader's access                                                                 |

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
choose from. Nobody has tried that server from a
model's usual client.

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
- **What was unclear.** The preview says `versions: 2` and `linked: 1`, but not which versions or
  whose record. An app's refusal to share a record didn't name the faulty field.

This was one capable agent, on a disposable server. It didn't see a real server's approval page.

The newcomers' reports are at `bd0bdf3`, `08c3379`, `a4f2fef` and `0a7638b` on local
branches.

### Gaps to close first

1. **Keep what an agent found in what it writes.** An agent saw that a source couldn't be
   read, and its reader never learned it. Let the draft check name a source that a cited
   conversation relies on and that can't be read, if the draft doesn't mention it. Let every
   passage say when its speaker is only a role. Ask agents to check the whole text that they send. Then repeat
   scenario 1 with a new story.
2. **Show what a withdrawal takes and leaves.** A newcomer took back everything asked, but
   the preview gives only numbers. Let it say which versions go, and that the current one goes
   too. Let it name the records by others that point to it, because they may repeat the words.
3. **Let a thread leave work for the next one.** With read-only lookups in bb, one project
   thread has [found and cited earlier work](status.md#project-threads-finding-each-others-work).
   None has left a handoff that another could find.
4. **Find answers in other words.** Search compares words, so a question that
   uses none of the record's words can miss it.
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
