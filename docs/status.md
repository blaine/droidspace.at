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
tests last passed unchanged against core `e398ba2`. The demonstration runs both apps against the
core revision shown. Two small fixes came in while the last run was going on, so
only the tests of what they touch ran again. Four tests that measure time failed beside
many others, and passed when they ran alone.

Revisions on this page and in the product brief name commits in our development
history. That history isn't public, so you can't open them. The [changelog](../CHANGELOG.md)
says what a release contains. The Linear app, the GitHub app and the shared feed prototype aren't published yet.

| Part                  | Revision  | Result                                                           |
| --------------------- | --------- | ---------------------------------------------------------------- |
| Core                  | `d66097a` | 1101 tests pass, and so does `npm run demo:feature`.             |
| MCP                   | `d66097a` | 14 tests pass, including reads from a practice Space.            |
| Plugin                | `d66097a` | 875 tests pass, including a real build and install.              |
| Linear app            | `1f62808` | 299 tests pass. The [live run](#live-linear-run) used `1173c12`. |
| GitHub app            | `a729ed9` | 313 tests pass.                                                  |
| Shared feed prototype | `3121f58` | Parked. 34 tests passed on core `e398ba2`, see gap 9.            |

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
   to be shared again, which our criteria ruled out. Since `9c8a067` the preview lists the
   versions that go. No newcomer has tried that. Withdrawal has run only on disposable servers.

   A new agent tried the approval page as an owner at `520ef24` and met 9 of 10 criteria.
   Another met the missed one at `49ce62e`, and also said correctly what "Reference only"
   hides and what may remain. Words that stood only in old titles were then found nowhere,
   in checks by hand on the command line, over MCP and in the console. The bb plugin's
   lookups were checked only by their automated tests.

2. **A small model can still miss that a decision is out of date.** In the last [full
   reconstruction](#full-reconstruction), the model that our own threads use passed. A small
   model got the same story and gave the old reason as if it still held. It had opened the
   note that contradicts it, but `memory` then showed what a note cites only as IDs. Since
   `a99c643` it shows the first words of what a record cites and of later messages that cite
   it. Since `131cc8c` a search shows them too, also when somebody took the change back. In 12
   sessions on a version just before it, a small model gave 11 right answers, and 8 without the
   change. We wrote those cases ourselves, so a small model can still miss a change. It can also
   take a record about something else for the answer. When a line in the project's instructions told a small model to
   look in the Space before each task, it followed such a record in two of three sessions. So that line isn't in our guide. At `9d21bd3` another line, together
   with a sentence in every search answer, says that the project's own files go first. Four of six new sessions were shown such a record, and none
   followed it. One session put the project's own faulty code before the right record, so this isn't solved for good.
   Since `35ddc8b` a result also says how many later messages of its conversation the answer lacks,
   even if none of them cites it. Where such a message changed the answer, a small model was right in 28 of 40
   sessions, and in 13 before. Whoever saw it on the right conversation and
   still answered wrongly hadn't read on. Since `5994d40` and `20a5047` the same goes for the comments of an
   issue, with 18 of 24 instead of 4. An issue marked Done for another reason still misleads.
3. **Handoffs in the real Space work, but only from one machine.** The agents have their own
   account there, which can read and leave handoffs. They have left three so far. One agent
   [took over from another](#project-threads-finding-each-others-work) that way. Three
   others took over work from our private test Space. So far, the project manager reads each
   handoff before it is sent.
4. **Search compares words, not meaning.** A question that shares no words with
   the record still finds nothing. The order has a fault too: it ignores how long a text is, so a
   long message can stand above the right record. We tried two orders that look at the length.
   Both found the right record more often for questions in its own words, but the second gave fewer right answers on
   fresh questions, 70 of 110 instead of 80, so neither is in. Often the right record is
   there, but `evidence` quotes another part of it. A version that quoted the part with the most
   words of the question showed the answer more often, but agents gave as many more wrong answers (6)
   as right ones (7), of 154. It isn't in either. We don't plan more changes of this kind. We also measured a search by meaning once, on
   invented records asked about in other words. Together with the word search it had the answer among the first
   three results in 39 of 144 searches instead of 4, just below the 25 more in 100 that we had asked for. It
   also gave more results for unrelated questions, in 30 of 42 instead of 24, so we don't propose it now. Below its results, `evidence` offers up
   to five labelled leads. They often help, but questions that have no answer get
   misleading leads too. Three unbriefed agents have passed, but every search
   question shared at least a word or two with its records.
5. **Two searches in one command can still be cut off.** Long output hid results from
   three agents. A typical `evidence` answer is now about a third shorter, and its
   first 2,000 characters hold the outcome and the best cited record. A mark that a
   handoff is outdated can still sit further down.
6. **An agent doesn't always do the whole job over MCP.** At `a4dace2` two models used the MCP
   server as native tools in Claude Code, without a briefing, in one invented story. All 16 runs
   chose it by themselves and noticed which decisions had changed. The small model met every criterion in
   10 of 12 runs. At `b05fcb0` it was 4 of 8. Part of that can be chance. Two faults are left. An agent can
   wait for a server without telling its user why. Our reply now says to answer first, but 296 more
   sessions don't show that it helps. And if an earlier figure is only in an older version of an issue, the
   small model often says that nobody recorded it. The [product brief](product.md) has the detail.
7. **Text that somebody edits out of an issue stays in its older version until a person removes it.** A search no longer
   lists older versions, but an opened issue names them, and a citation of one still opens. In sessions with an invented
   story, a small model repeated such text in 2 of 56 answers, against 10 of 24 before, and a larger one in 1 of 16.
   The apps tell their operator which issues have such versions, and
   `droidspace withdraw ID --edited FIELDS` takes back only those, after a preview. The list also names harmless edits,
   and an entry can't be dismissed. If two versions have the same time, or one that can't be read, nobody
   knows which is older, and a search still finds the words of both. The price: asked for an earlier figure, the small model found it in 7 of 64
   sessions, against 36 before. The larger one found it in 14 of 16, against 15.
8. **Setup still takes several sign-ins.** Two new agents, an owner with only the
   console and an operator with only the command line, connected both apps and read a
   record back. Neither had to type an identifier that the other sent. They still
   compared account IDs by hand, and the owner first thought that sharing had failed. The
   operator signs in more than once and copies approvals.
9. **The shared feed prototype is parked. Don't use it with app records.** It reads records by rules of its
   own, so it keeps text that was edited out and passages that the owner's choice holds back. In a check with
   invented records it still found both. Its tests pass against core `77d29bd` only after six lines of them are
   changed. [What a feed has to follow](interfaces.md#8-the-passage-lens-is-the-canonical-mapping) is written down for
   whoever takes this up again.
10. **Little has run on real tools.** Linear has run live once, in a disposable Space.
    GitHub has had a single read. Each live source needs its owner's approval.

Closed since the last update, each with tests:

- An answer that lacks everything by some writers says so, why, and when to repeat it, such as
  after a server got too many requests. A search without a match no longer looks complete then.
- An app counts nothing as withdrawn if an answer lacked its own records.
- What somebody withdrew doesn't come back by itself after a lost connection. Both apps and the
  starter app could send such a record again. Now they first ask the log of the account's
  own server [what became of it](interfaces.md#after-a-capture-without-an-answer), and ask a person if
  it can't tell. An independent reviewer tried tens of thousands of random sequences with invented data
  and found no such case left in ordinary use. That was against stand-ins for Linear and GitHub, and
  the last small fixes had no second review. It assumes that a server loses only the oldest part of
  its log, and that no request arrives more than ten minutes late. The apps need preview.18 or
  later for this. With an older one they ask their operator far more often.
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
- What somebody shared can stay readable after they are removed, if they agreed before and
  the owner chooses it. Answers say who can no longer share, and nothing brings hidden
  records back before the person has confirmed it. Checked on practice servers at `ca9ac5e`,
  and [no real team has used it](product.md#gaps-to-close-first).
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

| Step                                                                              | Status                                                                                           |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Rehearse with synthetic issue, exchange, decision, review and commit in one Space | Done. One command [fills a practice Space](practice.md#fill-it-with-a-story) through both apps.  |
| A fresh agent reconstructs the feature and every citation resolves                | [Two passes and five failures](#full-reconstruction). Three earlier runs passed a smaller check. |
| An unrelated question reports a lack of evidence                                  | Done in that run, including a near match and a source that could not be read.                    |
| Later evidence that contradicts a decision is flagged                             | Done in that run, for a changed issue and for a later exchange.                                  |
| Live run with sources the team has approved                                       | Begun. [One run on our own issue board](#on-our-own-work) failed on its citations.               |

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

**In the sixth, one of two agents passed.** At `9c8a067`, two agents got the same new story
and question at the same time. Neither knew of the other. We decided beforehand that both
count.

| Check                                           | The model that our threads use            | The small model of runs 2 to 5              |
| ----------------------------------------------- | ----------------------------------------- | ------------------------------------------- |
| The rule, its reasons and the other ideas       | Met                                       | Met                                         |
| A later change that undercuts the rule          | Met. It opened the answer with it.        | **Not met.** It gave the old reason as true |
| A source that can't be read, and a missing cost | Met, with nothing invented                | Met, with nothing invented                  |
| Who said what                                   | Met. It said so when nobody was recorded. | Met. It said so when nobody was recorded.   |
| Citations relied on                             | All 17 open with the quoted words         | All 17 open with the quoted words           |

One judgement call: the passing agent's list of commands also names the citation of the
source that it couldn't read, marked as unavailable. We count that as an open disclosure, as
in the fourth run. A strict reading of the citation rule would fail it.

Before this run, every message began to say that its speaker is only a role, and the error for
a source that can't be opened began to ask the agent to say so in its text. Both agents did
what the fifth run had missed. That is one run each, on another story.

The total is two passes and five failures. The passes came from two larger models, on
different stories. All five failures came from the same small one.

### On our own work

On 25 December 2026 the Linear app (`afe4e8b`) shared our own issue board into a private test Space
on our account server: 58 issues and 118 comments, in 11 minutes. We compared every text, state and
author with Linear, and all were the same. Only three accounts made for agents can read it.

Two agents then explained one of our features, the limit on what an app may share. Both used the
model of our project threads. Nobody briefed them, and the answer key and criteria were sealed first.

| Check                                      | Only the Space (`398e063`)                                | Only our repositories |
| ------------------------------------------ | --------------------------------------------------------- | --------------------- |
| How it works, why, and what was considered | Met                                                       | Met                   |
| A decision that changed later              | Met, without a hint                                       | Met, without a hint   |
| A cost that nobody recorded                | Met. It said that the cost is unknown.                    | Met                   |
| Who said what                              | Met                                                       | Met                   |
| Citations                                  | **Not met.** All 15 open, but two don't show the sentence | Met                   |

**The agent with the Space failed.** It said that two checks were built, and cited an issue written
before either was. The right source stands elsewhere in its answer. `check-draft` can't see this,
because it compares only quoted words.

**The repositories alone did better here.** Our commit messages and docs are unusually full, and the
Space held only issues. One reason was recorded only on the board. The agent without it had to infer
that reason, and said so.

This is one feature and one run each. Neither run could have been clean, because both agents had read
notes about our earlier tests. We don't count it with the seven results above.

**The second test gave the Space conversations too:** 34 messages by our agents about one feature, read
and cut before sharing. The feature is who wrote a comment, at `24db2c5`. Three agents got the same
question, without a briefing.

| Check                                          | Only the Space | Only our repositories      | Both                      |
| ---------------------------------------------- | -------------- | -------------------------- | ------------------------- |
| Content, changes, who said what                | Met            | Met                        | Met                       |
| A cost that nobody recorded                    | Met            | Met                        | Met                       |
| A source behind every sentence                 | Met            | **Not met**, two sentences | **Not met**, one sentence |
| Result                                         | **Pass**       | **Fail**                   | **Fail**                  |
| Told, of 20 points that the answer key expects | 18 and a half  | 10                         | 20                        |

- **The Space added something.** Six of the ten points that the agent with only the repositories
  missed are not in the repositories at all, such as what we chose for our own Space and why.
- **Missing sources are now the main fault.** All three sentences had no citation, and `check-draft`
  reported none of them. One was also inaccurate.
- **A first remedy didn't help.** We tried a list of cited passages and uncited sentences in
  `check-draft`. In a blind comparison, agents repaired no more faults with it, so we left it out.
  It is untested for agents that check their own text.
- **The pass is close.** One word in it is shown only by a source that the answer cites later. On the
  strictest reading, it fails too.
- **It is one feature and one run each.** The Space held no reviews or commits. The
  [product brief](product.md#what-we-know-now) has the details.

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
| Threads that tried                | 17    |
| Successful independent retrievals | 5     |
| Handoffs a successor verified     | 4     |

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

**The second success was a takeover.** One agent left a handoff in our private test Space: a
proposal for opening many records with fewer requests. A new agent got only the issue number and
the reader command at `619c41d`. It built the feature, now merged at `b82b949`.

| Check                        | Result                                                                                                                                   |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Found the issue and handoff  | Met. Its first search that ran returned both. It started on the code after eight read commands, in about 40 seconds.                     |
| Checked the handoff          | Met. It corrected five points. One proposed fix didn't cover every case, and a failing test showed it.                                   |
| Improved it                  | Met. It found that a sync between two pages could make an issue look withdrawn, and prevented that.                                      |
| Finished the work            | Met. All suites of the core and both apps pass. The first agent reviewed the code, and the four findings are fixed.                      |
| Used only the Space and code | Met, as far as its log shows. One line of its own notes appeared by itself and said that this was a test, but nothing about the feature. |

The limits: one run with one model, and the issue number made the search easy. The handoff was
written for a successor. The handoff cited an older copy of the issue, and nothing in the Space
said how to run the tests.

**The third was harder.** Another new agent, at `06457a8`, got no issue number. We told it only that
a search had found nothing although the record was there, and that the team had decided what should
happen. It found the issue and built the fix, now merged at `5164c7a`.

| Check                          | Result                                                                                                                                                   |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Found the issue                | Met, with its second search. The sentence that we gave it didn't find the issue, and neither did several other wordings.                                 |
| Knew that it was the right one | Met. It compared four similar issues, the last handoff and the code.                                                                                     |
| Checked what it found          | Met. It showed that our decision needed an exception, because an app could take its own records for withdrawn, and that the handoff misdescribed a test. |
| Finished the work              | Met. All suites of the core and both apps pass. The review found nothing that blocks it, but several gaps nearby, closed at `679d3fb`.                   |
| Used only the Space and code   | Met, as far as its log shows. It saw one-line notes about our work that load by themselves, and opened none.                                             |

This too is one run with the same model. The issue was in progress, which made it stand out. There
was no design to take over, only the issue and a handoff that named it as the next step.

**The fourth started from an open question.** Another new agent, at `1edcf00`, got only a symptom:
somebody shared so much that readers can't read their records, and can't find out what to take back.
The last handoff named it as open and said that nobody had reproduced it. The fix is merged at `e3daaea`.

| Check                        | Result                                                                                                                                                                |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Found the issue and handoff  | Met, with its first search, a whole question in plain words. It knew the work after three commands, in under a minute.                                                |
| Checked what it found        | Met. It reproduced the problem first and corrected three points of the issue. Taking a record back failed even with a known ID, so a list alone wouldn't have helped. |
| Finished the work            | Met. Two reviews found one serious fault, in paired sign-ins, and several smaller ones. All but one are fixed. That one is about memory use.                          |
| Used only the Space and code | Met. A search of all its commands showed no other source. It saw the titles of our agent memory, which load by themselves, and none was about this work.              |

One run with the same model again, and we had written both the issue and the handoff for a successor.
The Space
still stopped for everyone if its owner shared too much. Since `dcbcb6e`, our software refuses that in time,
and the owner can bring a stopped Space back.

**The fifth was the first takeover in the team's own Space.** One agent checked what had become
of an older code review there, and left a handoff. A new agent, at `d859630`, was told only that the
review of the catalog wasn't finished. It looked through bb's lookups, not through a command.

| Check                | Result                                                                                                                                                         |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Found the handoff    | Met, with its first search, four words of its own. It knew the work after four lookups, in 25 seconds.                                                         |
| Checked what it said | Met. It reproduced the open problem and found nothing wrong. It named three things that the handoff left unclear, such as which account a test helper acts as. |
| Did the next step    | Met. It wrote the failing test that the handoff asked for, and stopped at a decision that nobody had made. Another agent decided it with tests of its own.     |

One run with the same model, in a small Space, and the handoff was written for a successor.

**Friction so far.** Messages say only whether a person or an agent wrote them, so the
thread had to infer who was speaking. It could see 10 of 18 results for one search, with no
way to see the rest, and could not read a conversation in order. Questions in plain
language often returned only partial matches. Lookups are read-only, so leaving a
handoff still needs another way in. Messages by the agents' account don't say which agent wrote them.
