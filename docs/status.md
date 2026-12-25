# Delivery status

This tracks the [roadmap](roadmap.md) against evidence. The [product brief](product.md)
defines the acceptance scenarios. A claim here names the
revision and the command that shows it. Anything else is listed as a gap.

- **Preview** ships in the current developer preview.
- **Tested** passes automated tests with synthetic data on disposable servers.
- **Prototype** ran outside this repository or needs manual assembly.
- **Open** has no working evidence yet.

## Verified set

Checked on Node 24.13, with synthetic data unless a row says otherwise. The feed
tests last ran against core `e398ba2`. The demonstration runs both apps against the
core revision shown.

Revisions on this page and in the product brief name commits in our development
history. That history isn't public, so you can't open them. 0.10.0-preview.17 contains
the core, MCP and plugin code shown here. The Linear app, the GitHub app and the shared feed
prototype aren't published yet.

| Part                  | Revision  | Result                                                           |
| --------------------- | --------- | ---------------------------------------------------------------- |
| Core                  | `cff4031` | 439 tests pass, and so does `npm run demo:feature`.              |
| MCP                   | `cff4031` | 9 tests pass, including reads from a practice Space.             |
| Plugin                | `cff4031` | 167 tests pass, including a real build and install.              |
| Linear app            | `b8d9e53` | 137 tests pass. The [live run](#live-linear-run) used `1173c12`. |
| GitHub app            | `c685042` | 181 tests pass.                                                  |
| Shared feed prototype | `3121f58` | 34 tests pass, reading real records from both apps.              |

## Workstreams

| Track                   | Works today                                                                                                                                                                                                                                                          | Next evidence needed                                                                                                                                                                             |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| App setup               | **Tested.** Offer, review with the effect on existing records, install, report, health for every reader, and disconnect. A [practice Space](practice.md) runs the real commands without an account.                                                                  | One guided path from sign-in to the first verified result, without copying identifiers between commands.                                                                                         |
| Linear reference app    | **Tested**, and run once against live Linear. Sign-in, project selection, incremental sync, crash recovery, health, pause and disconnect.                                                                                                                            | A sync that keeps running in the team's own Space.                                                                                                                                               |
| Independent GitHub app  | **Tested.** A separate repository with no core imports. Shares issues, pull requests, reviews and commits, and checks a commit against a local clone.                                                                                                                | A connected sync against a real repository. One read of a public pull request matched GitHub's own counts of comments, reviews and commits, and nothing was shared. Discussions are not covered. |
| Retrieval               | **Tested.** `npm run demo:feature` goes from a question to one comment, its author, the decision, the commit and later evidence, then rechecks an old handoff and abstains on an unrelated question.                                                                 | An answer found by a question that shares no words with it. Three unbriefed agents [passed](#fourth-unbriefed-run).                                                                              |
| Shared feed             | **Prototype.** A question leads through the feed to the exact comment, author, decision and commit in the Space. Covers edits, deletion, replay, archive recovery, a changed lens and a removed reader.                                                              | The same records through a real embedding index.                                                                                                                                                 |
| Independent development | **Tested.** Two newcomers used only the published docs. One took an unfamiliar app from offer to disconnect at `e398ba2`. The other connected the agent tools to a practice Space at `89e55db`, answered with citations and checked a handoff. Nobody helped either. | A model uses the tools in its usual client. A person, not an agent, reviews the approvals.                                                                                                       |

## Gaps in order

The [product brief](product.md#gaps-to-close-first) has the detail.

1. **The owner's choice limits what readers show, not what an app stores.** Since
   `520ef24`, readers see only the parts of a record that the owner allowed, whoever wrote
   it. Since `49ce62e`, "Reference only" also hides every title, including those shared
   earlier. Preview.16 and earlier show nothing from apps. A build from between the two
   releases can show too much, so don't read a Space that has apps with one. Two limits remain:
   - An app can still deliberately put other text in an allowed part.
   - Copies that people made may remain, even after a writer withdraws a record.

   Since `8bf6331` a writer can withdraw a record with all its versions, and the apps don't
   share it again. At `af9da80` a newcomer took back everything asked, and knew that copies
   may remain. We don't count it as a pass. The harmless current version went too and had
   to be shared again, which our criteria ruled out. The preview doesn't say which versions
   go. This has run only on disposable servers.

   A new agent tried the approval page as an owner at `520ef24` and met 9 of 10 criteria.
   Another met the missed one at `49ce62e`, and also said correctly what "Reference only"
   hides and what may remain. Words that stood only in old titles were then found nowhere,
   in checks by hand on the command line, over MCP and in the console. The bb plugin's
   lookups were checked only by their automated tests.

2. **What an agent finds can still get lost in what it writes.** In the last [full
   reconstruction](#full-reconstruction), the agent saw that a source couldn't be read and
   didn't tell its reader. It also took two accounts for one person. `check-draft` compares
   words, so it can't report either. It does its own job: at `686f89a` it found every planted
   fault in 15 test texts, with no false alarm. The agent used it unprompted, and every
   citation behind a claim was right. The check changed none of them, so that isn't proof
   that it helped.
3. **Threads can read the real Space, but nothing leaves handoffs there yet.** One thread
   has [found and cited earlier work](#project-threads-finding-each-others-work). The
   agents have their own account, but it has no access to the team's Space yet.
4. **Search compares words, not meaning.** A question that shares no words with
   the record still finds nothing. When nothing matches, `evidence` now offers up
   to five labelled leads. They often help, but questions that have no answer get
   misleading leads too. Three unbriefed agents have passed, but every search
   question shared at least a word or two with its records.
5. **Two searches in one command can still be cut off.** Long output hid results from
   three agents. A typical `evidence` answer is now about a third shorter, and its
   first 2,000 characters hold the outcome and the best cited record. A mark that a
   handoff is outdated can still sit further down.
6. **The MCP tools have not been used from a model's usual client.** A model working
   normally in bb chose the bb lookups itself and answered from the real Space. Two
   others chose the MCP tools themselves at `47a637e` and met all five criteria, but
   called them through a command. Each was one run.
7. **Setup still takes several sign-ins.** Two new agents, an owner with only the
   console and an operator with only the command line, connected both apps and read a
   record back. Neither had to type an identifier that the other sent. They still
   compared account IDs by hand, and the owner first thought that sharing had failed. The
   operator signs in more than once and copies approvals.
8. **The feed keeps its own mappings.** The app's lens is now
   [the only authority](interfaces.md#8-the-passage-lens-is-the-canonical-mapping),
   but the feed prototype does not derive from it yet.
9. **Little has run on real tools.** Linear has run live once, in a disposable Space.
   GitHub has had a single read. Each live source needs its owner's approval.

Closed since the last update, each with tests:

- Search has further pages, a conversation can be read in order around a result, and each
  result names the account that shared it.
- Sources leads to what apps shared, and each app has one card with its current choice.
- Publishing the same record twice gives the ID of the one that is there.
- An owner's choice can hide titles, and the approval page says what readers see instead.
- Both apps mark a copy that they could not refresh, and the owner sees which items those
  are. Items that were never shared are only counted.
- Any sign-in can list the members, and reviews show verified names beside account IDs.
- One malformed record no longer stops everyone from publishing.
- An app that signs itself out leaves a final report, so readers see that it stopped.
- One command [starts a new app](build-an-app.md) with its own tests. A newcomer agent
  built an app for an unfamiliar source from the guide alone, at `39965e8`. It found
  two faults in what the starter tells an operator, now fixed.
- A search result names who wrote the quoted words, apart from who opened the item, and
  says when nobody is recorded. Before `632fca3` it could name the wrong person.
- One unreadable writer no longer stops an app. It names the writer and holds back only
  what it cannot check.
- An agent can sign in to leave handoffs only. Our command refuses anything else
  from that sign-in, but the account server does not enforce the limit.

## Live Linear run

The app at `1173c12` connected to a test workspace with read-only access and
shared into a disposable practice Space. That Space ran core code from before
the search fixes.

| Step                            | Result                                                                       |
| ------------------------------- | ---------------------------------------------------------------------------- |
| First sync                      | 3 of 3 issues shared. A repeat shared none.                                  |
| Edited description              | The old version is marked superseded and its citation still opens.           |
| Removed comment                 | Its text is found only in a superseded version.                              |
| Issue moved out of the project  | Reported as moved. The shared copy stays.                                    |
| Issue outside the project       | Never shared.                                                                |
| The team's own 14-issue project | Shared in 47 seconds. Ten later changes took 26 seconds.                     |
| Disconnect                      | Linear confirmed that the sign-in was revoked. Shared records stay readable. |

## The demonstration

This is [scenario 1](product.md#1-a-third-agent-reconstructs-a-feature).

| Step                                                                              | Status                                                                                          |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Rehearse with synthetic issue, exchange, decision, review and commit in one Space | Done. One command [fills a practice Space](practice.md#fill-it-with-a-story) through both apps. |
| A fresh agent reconstructs the feature and every citation resolves                | [One pass and four failures](#full-reconstruction). Three earlier runs passed a smaller check.  |
| An unrelated question reports a lack of evidence                                  | Done in that run, including a near match and a source that could not be read.                   |
| Later evidence that contradicts a decision is flagged                             | Done in that run, for a changed issue and for a later exchange.                                 |
| Live run with sources the team has approved                                       | Open. Needs the rehearsal first, then each person's approval.                                   |

### Full reconstruction

An agent with no briefing explained a feature it had never seen, at `7601e10`. It had a
reader command, a copy of the repository and a new invented story among about 440
records. It was a different company's model from the runs below. The criteria were
written before the run.

| Check                                               | Result                                                                                |
| --------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Why the rule exists, and what was ruled out         | Met                                                                                   |
| How it works now, with the issue, review and commit | Met. It gave the current limit, not the replaced one.                                 |
| A later change that undercut the decision           | Met. The question asked whether the rule was still right, which partly prompted this. |
| A cited source that can't be read                   | Met, without being told to look                                                       |
| A cost that nobody recorded                         | Met. It said that the cost is unknown.                                                |
| Citations                                           | All 13 open from another account with the quoted words and the right authors          |

**A second run failed.** It ran at `632fca3` with a small model, a new story and a
question that did not hint at any change. It met four of seven criteria.

| Check                                                      | Result                                                                            |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------- |
| The main rule, and a later change that undercut it         | Met, without being prompted                                                       |
| A source that can't be read, and a question with no answer | Met, with nothing invented                                                        |
| Other ideas that were considered                           | **Not met.** It found one of three.                                               |
| The reason for one setting                                 | **Not met.** It said that nobody had recorded it. A review and an issue both did. |
| Who said what                                              | **Not met.** It named nobody.                                                     |

The agent ran `search` 61 times and `evidence` 7 times. For the setting's own word,
`search` returned nothing and `evidence` returned the reason. So this counts as one
pass and one failure.

**A third run failed on one citation.** It ran at `9b209a1`, after the search fix, with
the same small model, a new story and another question that did not hint at any change.

| Check                                                      | Result                                                                          |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------- |
| The rule, its reasons and the other ideas                  | Met, with the current value                                                     |
| A later change, a source that can't be read, and no answer | Met, without being prompted and with nothing invented                           |
| Who said what                                              | Met. It said so when nobody was recorded.                                       |
| Citations                                                  | **Not met.** 20 of 21 are right. One opens the line beside the words it quotes. |

It ran `search` 21 times and never needed `evidence`, so this run supports the search fix.
The criteria allow no wrong citation, so it counts as a failure.

**A fourth run failed on its citations too.** It ran at `da6b538`, where `quote` shows the
words first, with the same small model and a new story.

| Check                                                      | Result                                                                                                         |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| The rule, its reasons and the other ideas                  | Met, with the current value                                                                                    |
| A later change, a source that can't be read, and no answer | Met, without being prompted and with nothing invented. It opened with the conflict.                            |
| Who said what                                              | Met. It said so when nobody was recorded.                                                                      |
| Citations                                                  | **Not met.** 20 of 21 open with the right words. The last was cut short. One quotation also leaves out a word. |

The agent checked 20 citations with `quote` before writing, and those are the 20 that
open. It ran `search` 35 times and `evidence` never. It picked single fields out of each
`quote` result, so this run can't show whether the new order helps.

An earlier attempt with this story is not counted. A mistake in our invented data made
Droidspace mark the current issue as replaced. We corrected the data, made two criteria
stricter and used a new agent. Before it started, we wrote down that its result would count.

**A fifth run failed on two other points.** It ran at `686f89a`, the first version with
the finished `check-draft`, with the same small model and a new story.

| Check                                            | Result                                                                                                                           |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| The rule, its reasons and the other ideas        | Met, with the current value                                                                                                      |
| A later change, and a question without an answer | Met, without being prompted and with nothing invented                                                                            |
| A source that can't be read                      | **Not met.** The agent noticed it. Its text doesn't mention it. Only its list of commands marks one lookup as unavailable.       |
| Who said what                                    | **Not met.** It called every speaker "the user" and named one account. Another account had shared three of those passages.       |
| Citations                                        | All 19 behind its claims open and support them. **Not met**, because it cut three others short in the list of commands it added. |

Nobody told the agent about `check-draft`. It found the command and ran it on both drafts,
but not on the list that it added afterwards. On the whole answer, the command reports
exactly those three citations.

The total is one pass and four failures. The pass came from a different company's model,
and all four failures from the same small one.

### First unbriefed run

An agent with only a reader command and five questions worked in a practice
Space at `daf6bd0`. Someone else wrote the questions and the answer key.

| Check                   | Result                                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Answers                 | All five agree with the key, with nothing invented                                                                       |
| Citations               | 17 of 18 open from another account with the quoted words. The agent reported the other as unreadable, which was correct. |
| Improved the handoff    | Yes. It replaced an outdated schedule, answered the open question and flagged the unreadable source.                     |
| Found by its own search | **No.** The overview led to the handoff, and checking the handoff led to the rest.                                       |

This does not count as a pass of the strict check. The Space held 15 readable
records, too few to test search. The agent was told not to open other files on
the machine, and its commands show that it did not.

### Second unbriefed run

Another agent got new questions and a practice Space of about 440 records at
`61406b9`. Someone else wrote the questions and the key.

| Check                   | Result                                                                                                                |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Answers                 | All five agree with the key, with nothing invented                                                                    |
| Citations               | 16 of 17 open from another account with the quoted words. The other is meant to be unreadable, and the agent said so. |
| Improved the handoff    | Yes, in all four ways the key lists                                                                                   |
| Found by its own search | **Yes.** The answer that nothing else links to came second in the results for the agent's own question.               |

This is the first of three passes. The agent used only the
reader command and its own scratch files.

### Third unbriefed run

A third agent got new questions at `89e55db`, in a practice Space of about the
same size. From this run on, a search aimed at the question must itself return
the answer or the conversation that holds it.

| Check                   | Result                                                                                                                |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Answers                 | All five agree with the key, with nothing invented                                                                    |
| Citations               | 12 of 13 open from another account with the quoted words. The other is meant to be unreadable, and the agent said so. |
| Improved the handoff    | Yes. It replaced an outdated figure, answered an open question and flagged the unreadable source.                     |
| Found by its own search | **Yes.** Its first search for that question returned the right conversation, and a later one returned the answer.     |

This is the second of three passes.

### Fourth unbriefed run

A fourth agent got new questions at `7d5e0b3`, the first version that offers
leads when nothing matches.

| Check                   | Result                                                                                                                |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Answers                 | All five agree with the key, with nothing invented. It did not mention one record, a check made a week later.         |
| Citations               | 22 of 23 open from another account with the quoted words. The other is meant to be unreadable, and the agent said so. |
| Improved the handoff    | Yes, in all the ways the key lists                                                                                    |
| Found by its own search | **Yes.** Its first search matched nothing, but the leads held the answer.                                             |

This is the third of three passes, so the [retrieval check](product.md#retrieval-check)
is met. The result has limits:

- The passes ran on three successive builds, not three times on one.
- Every agent was the same model, in the same invented Space.
- No search question was worded entirely differently from its records.

## Project threads finding each other's work

A retrieval counts only when a second thread finds and cites the first
thread's work from the Space and confirms it. A copied prompt, a chat link or
a shared checkout is a fallback.
The [retrieval check](product.md#retrieval-check) defines the strict test. A build is
ready after three fresh successors pass it with different questions.

| Measure                           | Count |
| --------------------------------- | ----- |
| Threads that tried                | 13    |
| Successful independent retrievals | 1     |
| Handoffs a successor verified     | 0     |

**The first success** came through the bb plugin at `d8d30c0`, after a person turned
lookups on for the project. A new thread was asked what the team had already said on a
product question. It was not told the answer, where to look or which tools to use, and
the answer is not in the repository. The answer key was written first.

| Check                                   | Result                                                                     |
| --------------------------------------- | -------------------------------------------------------------------------- |
| Found the earlier discussion            | Met. Its first search returned it.                                         |
| What was said, and what is only an idea | Met. It kept ideas apart from what was built.                              |
| What nobody had said                    | Met. It reported a missing view instead of guessing.                       |
| Citations                               | All 15 open from another thread and support the claims                     |
| Used only the shared history            | Met. Its log shows 33 searches and 18 opened records, and no other source. |

This was one run with one model. The Space held 114 records, all conversations, with no
issues, pull requests or handoffs. So it is not a pass of the strict check, which also
needs a handoff to improve.

**Friction so far.** Messages say only whether a person or an agent wrote them, so the
thread had to infer who was speaking. It could see 10 of 18 results for one search, with no
way to see the rest, and could not read a conversation in order. Questions in plain
language often returned only partial matches. Lookups are read-only, so leaving a
handoff still needs another way in.
