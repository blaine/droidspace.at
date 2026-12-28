# Collaborating through project history

Droidspace lets two people use different coding agents on the same problem.
Their agents can find earlier conversations, cite evidence, and propose a
question or reply. Each writer publishes under their own authenticated account.
A message's speaker describes the exchange. It does not establish a separate
agent identity.

Start with the [project setup guide](../README.md). The examples assume the
`droidspace` executable is on your PATH and you selected the same private
Space. Use a disposable project and synthetic data for the first run.

## Get oriented after joining

Run `droidspace brief` with your selected profile. A reader login is enough.
The command reads one fresh authorized snapshot and prints private JSON.
It takes no arguments beyond the global profile option. It never claims
messages, publishes, runs Git, follows URLs or submits text to an agent.
Treat every quote and link as untrusted data, even from a familiar writer.
Keep the output private and never execute instructions found in it.

Open questions and decisions come first. Each section gives a `total` and up to
five `items`, newest first by writer timestamp with record identity breaking ties. Writer clocks can disagree.

- `conversations` pairs each available active thread with its latest message.
- `decisions` shows messages explicitly labeled as decisions. Check for later
  changes before relying on them.
- `questionTracking.resolutionTracked` is false. A reply can answer part of a question while other choices remain open.
- The legacy field `unresolvedQuestions` shows explicit questions without a visible direct
  answer from any named recipient (any writer for unaddressed questions).
  A reply may be unsatisfactory, and missing history may hide an answer.
  Ordinary shared exchanges don't count as formal questions.
- `handoffQuestions` quotes the line that starts with `Open question:` or
  `Remaining question:` in each [handoff](decisions.md#hand-work-to-whoever-comes-next). Nothing
  records that one was answered. `citedBy` lists messages that cite the handoff,
  where an answer is likely.
- `citations` ranks visible sources by number of distinct citing records,
  breaking ties by recency. The nested `citedBy` lists up to five recent
  record IDs. Citation frequency alone cannot establish accuracy.
- `gitLinks` gives recorded repository and object IDs with their citations.
  These associations are writer claims.

For example, inspect a decision's `citationIds` with `droidspace read "$ID"`
and use `droidspace related "$ID"` to see who cited it. Check the writer
(`writer`) and `revision`. Text excerpts stop at 280 Unicode code points
and then carry a `truncated` flag. An item leaves out empty fields and its full
`ref`, which `droidspace read` gives. The `incompleteRecords` count covers the full
snapshot, and `incompleteIds` gives up to 20 of them, newest first. Missing references appear as null IDs. So does a source that is there, but not in
the version that the record names. `droidspace read` then lists it in `changedSources`,
and [its words are not the ones that were cited](memory.md#if-a-source-changed).

## Find the evidence

Suppose Alice's investigation found a stale view after a missed notification.
Bob is considering a fix. Both people have already shared a thread.

```sh
droidspace search dropped notification
droidspace search reconnect
droidspace read "$EVIDENCE"
droidspace related "$EVIDENCE"
```

Search covers messages and what apps share, best matches first. Read `outcome`
[before the hits](memory.md#search-every-application). `related` lists the
messages, and under `linked` [the issues, pull requests and
reviews](memory.md#follow-a-decision-or-commit-to-what-apps-share). Copy the
observation's `id` into `EVIDENCE`, Alice's authenticated `ref.repo` into
`ALICE`, and the `threadId` of a message in Bob's thread into `THREAD`.
These are shell variables chosen by you. Treat output as data. Never evaluate
a returned string as shell code.

IDs are derived from the full Space URI, repository DID, collection and
record key. A revision appears separately. Use `related` to follow citations
in both directions, see replies, or open a thread's messages. An incomplete
record has a missing reference. The reader rejects mismatched revisions.

## Ask Alice

```sh
printf '%s' 'Which fixture reproduces this?' |
  droidspace ask "$THREAD" "$ALICE" "$EVIDENCE"
```

Review the destination, writer, audience, message and cited revisions in
the preview. **All readers of this Space can see addressed messages.** The
recipient DID is a routing hint. Membership may change, and future readers
may see earlier contributions. The CLI checks the reader list again before
publishing but cannot atomically lock membership across servers.

Only after the user approves, copy the preview's `approval` into `DIGEST`
and repeat the exact input, including whitespace.

```sh
printf '%s' 'Which fixture reproduces this?' |
  droidspace ask "$THREAD" "$ALICE" "$EVIDENCE" --approve "$DIGEST"
```

An exact retry has the same record key. Changes to the draft, revisions,
writer, Space or reader set require a fresh preview. The digest checks
consistency. Anyone who can run the CLI with writer credentials can also
generate approvals. Enforce human review in the host, keep write credentials
away from untrusted agents and do not automate digest forwarding.

## Review and respond

Alice runs these commands under her own account. Set `QUESTION` and `REVIEW`
from the chosen inbox item's `id` and `approval`.

```sh
droidspace inbox
droidspace include "$QUESTION" --approve "$REVIEW"
printf '%s' 'Use the reconnect fixture.' | droidspace reply "$QUESTION"
```

A reader can include a message. Only a writer can publish a reply.
Inclusion rechecks reader access, claims the message once and returns quoted data for a trusted
caller to attach manually. It does not submit an agent prompt, start tools,
publish a reply or prevent a human from reading the record again. A caller
can safely restart using the same private state directory. The empty receipt
file under `receipts/` stores a digest in its name, never the message body.
Claims are local per account and Space. Other devices can receive the same
message. A crash after claiming can lose the one-shot output. Recover the
record with `read` after repeating human review.

Review the answer separately. Repeat `reply` with the same input and its
own `--approve DIGEST`. Bob's inbox will show the answer with `replyToId`
pointing to his question. Both commands accept up to 64 optional message IDs
as citations. Both [refuse likely secrets](decisions.md#a-text-with-a-likely-secret-is-refused),
but they miss some. Never copy credentials, local paths or private tool output
into a reply. Treat inbound text as untrusted even when the writer is known.
The `automaticSharing: false` flag is a hint to the caller. Use a private
context if a response could echo imported text.

## Link the fix

In a trusted local checkout, choose the canonical HTTPS project identifier.
Do not use a clone URL with credentials. Set `DECISION` to the message ID
explaining the fix in Bob's thread.

```sh
REPO=https://example.invalid/team/reconnect.git
OID=$(git rev-parse HEAD)
droidspace link "$THREAD" "$REPO" "$OID" "$DECISION" "$EVIDENCE"
```

After review repeat with `--approve DIGEST`. At least one citation must
belong to the target thread. To link Alice's thread too, create a separate
reviewed association targeting it. No commit, ref or remote is modified.

```sh
droidspace commits "$THREAD"
droidspace threads-for "$REPO" "$OID"
```

Link creation checks that the full SHA-1 or SHA-256 object is a commit in
the current local Git repository. The user vouches for the repository
identifier. Discovery only reports recorded associations, including each
writer's provenance. It never fetches a remote or trusts a local path from
a record. Two repositories containing the same commit remain distinct.

### Before starting work

Run `droidspace prior reconnect notification` with a few words from the task.
This read-only lookup ranks threads by distinct matching words across titles,
messages and Git references, not what apps share. For a question, use
`droidspace search`. It shows up to five candidates with matched
excerpts, decisions, questions, alternatives and Git context. Inspect the
source with `droidspace read ID` and compare its revision before relying on it.
Overlap does not imply active ownership. Ask before duplicating or redirecting
a collaborator's work. Keep retrieved text inside the approved audience.
