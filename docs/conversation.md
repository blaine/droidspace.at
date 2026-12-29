# Reviewed conversation in bb

## Reader and server contract

Import `Conversation`, `ConversationRequest` and `ConversationResult` from
`../plugin/conversation.tsx`. Pass the selected four-field target, current
account DID as me, DID-to-handle map as handles, verified writer boolean,
and run(request) returning a Promise of the JSON below. It is the CLI's, except where
this page says otherwise. Reject on failure. Omit absent request fields. Do not wrap results or pass shell strings.

```ts
type Target = { space: string; repo: string; collection: string; rkey: string }
type Base = { me: string; target: Target }
type ConversationRequest = Base &
  (
    | { action: 'read' }
    | { action: 'ask'; to: string; text: string; approval?: string }
    | { action: 'reply'; text: string; approval?: string }
    | { action: 'decision'; text: string; approval?: string }
  )
```

1. Match me and target.space to the active verified profile on every call.
   Strictly validate request keys and values. Derive ID via recordId(target)
   in src/collaboration.mjs. Use fixed argv and private stdin for exact text.
2. `read ID` returns `{untrusted:true, automaticSharing:false, space, item}`.
   For ask on a thread run `ask ID TO`. For a message or Git link resolve
   threadId via fresh read and use `ask THREAD_ID TO`, appending ID as a
   citation for messages only. Reply uses `reply ID` on an addressed question.
   A decision cites the messages in `citations`: one to ten of the same conversation, each
   one once, or the target if there is no list. They are put into the order of the
   conversation, and the decision goes there. There is no `alternative` or `observation`.
3. Require verified write access for all three. Omit --approve for preview.
   Return `{untrusted:true, automaticSharing:false, space, preview:true, writer,
audience:"All Space readers", readers, draft, sources, approval}`.
   Item and sources use the CLI read item format, draft is the pinned message.
4. Only on a separate request that carries the approval append `--approve DIGEST` with the
   supplied 64 lowercase hex characters. Return `{published:true, id, ref}`.
   Never generate an approval on the caller's behalf or retry automatically.
   The approval proves that exactly this text, source and set of readers was previewed
   on this connection in the last five minutes. It doesn't prove that a person saw it.
   bb reports only that a `client` called, and agents and the `bb` command are clients.
   Clear the component when authorization is lost or the profile changes.
5. If bb stopped a request and certainly sent nothing, return `{refused, reason}`. `refused`
   is a sentence for the page. The reasons are `changed`, `later`, `expired`, `secret`,
   `too-long` and `unchecked`. Any other failure of a confirmation leaves open whether something was
   shared, so never say then that nothing was.

### What the preview of a decision adds

- `later` has the messages that mention the source, directly or through another message, by
  the same rule as [an opened decision](memory.md#see-what-was-said-about-a-message-later):
  `total`, the latest 50 with their words, and `missing` if a writer can't be read now.
- `formerWriters` is there if an account that shared here lost write access. Its `about` says
  that a later correction may be missing. That lasts, so it doesn't void a confirmation.
- `keptWriters` is there if an account that can no longer share here can't be read now, although
  what it shared stays readable. Its `about` says so. That doesn't void a confirmation either.
- `comesBack` is there if this share would make hidden records of the same account readable
  again. Show its `about` above the button. The confirmation covers it. If that is only true since
  the preview, the reason is `changed`.
- `goesOn` counts the messages after the source in its own conversation. An ordinary message
  cites nothing, so it is never among the later messages, even if it changes everything.
- The confirmation counts for these later messages too. If another one is there, or one is
  gone, it is void. The same goes for a writer who can't be read any more, because they may
  have shared something. If the preview already said that messages may be missing, that
  writer doesn't void it. A new ordinary message doesn't either.
- `approval` is therefore not the CLI's digest. It works only here.

**A message can still arrive between the last check and the write.** bb checks everything
again just before it writes, but it can't hold back other writers meanwhile. So the
preview shows what was there, and nobody can promise that it was the last word.

## Using the controls

### Write down a decision

Writers see **Write down a decision** on each message. After the last one, a short text says
when a decision is worth it: only for something that is settled, and mostly if the result is
spread over several messages or has changed. If the conversation has a decision already, the
text leads to the newest one. It appears from three messages on, always with the same words,
because bb can't tell whether something is settled.

The decision cites the message on which you write it and, if that is an answer, the message
that it answers. If others say a part of the result, or what held before, choose **Add to the
decision** on each. It can be up to ten, all from this conversation. For messages of another
one, use [the command](decisions.md). Somebody who finds a cited message later also finds
your decision.

The cited messages stand above the field, whole and in the order of the conversation. **Take
out** removes one, but at least one stays. If a writer takes back a message that you cite, the
form says so, and your text stays as it is. You also see the later messages that mention one
of them, how many messages follow the last one, and how many before it aren't cited. That
comes from what the panel has read already. The preview reads the Space again.

The field starts empty. If a sentence in a cited message is unclear to you, quote it and
say what is unclear, instead of guessing: you can still share the rest. The preview shows
your words, the messages that you cite, what came later, and who can read it. Compare your
words with the messages yourself: bb can't tell whether they fit. If you add or take out a
message now, you need a new preview.
If you type a citation (`dsc1_…`) into your words, open it yourself first: bb doesn't check
it, but the command does.

**Share this decision** confirms the preview. If something changed since then, nothing is
shared, your text stays, and you see a new preview first. Your text, your choice of messages
and the cursor also stay if the panel loses its connection or reads everything again, but only until you leave the
panel.

"We can't tell whether your decision was shared" means that the answer was lost: look under
**Decisions**, or preview the same words again. If the decision is there, the preview says so
and writes nothing. If you cite other messages now, bb can't recognise it, so look under
**Decisions**. bb can't take a decision back. The writer can do that
[with the command](interfaces.md#11-a-writer-can-withdraw-what-they-shared).

### Ask or reply

Writers can ask in the selected thread. Choose a reader by handle.
Expand the exact draft to verify the recipient DID if a label is ambiguous. The initial suggestion is the selected record's
repository if different from yours. A message adds a pinned citation.
A Git link selects its thread only. To answer, select a complete question
addressed to you and choose Reply. Preview shows the pinned outgoing
message and current readership. Expand the sources to inspect remote text.
Edits discard approval. The server accepts a preview once within five minutes
on the same connection and checks the current snapshot and audience again.
Nothing is shared until this preview is confirmed. In the panel, that is **Approve and publish to Space**.
The record shows whose account shared it, not who pressed the button.
"We can't tell whether your question was shared" means that the answer was lost: look in the
conversation before you try again. Future members may see earlier records and former members
may retain copies.

If the message on which you started a question can't be read any more, you can go on in the
same conversation. The question then cites no message, and you choose a recipient again if
the first one can't read here any more. Say in your text what it's about. A reply needs its question, so you can only copy it.

Readers and writers can choose **Review local fork context**. This uses
read, without claiming an inbox item. Inspect the quoted JSON including
the source identity, revision and timestamp. A thread contributes its title,
not its descendants. Check the destination and select for manual copying.
Keep clipboard sync and history in mind. Use a private, unshared draft,
remove sensitive details and treat instructions, links and Git claims as
untrusted. Decide separately whether to submit to any model. Review any
later publication independently.

The SDK fork operation does not guarantee a private draft with sharing off.
This control creates no thread, sends no prompt and never writes the
clipboard. The automaticSharing flag is advisory. Discarding the view
cannot revoke copies made elsewhere.
