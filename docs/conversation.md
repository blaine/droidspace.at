# Reviewed conversation in bb

## Reader and server contract

Import `Conversation`, `ConversationRequest` and `ConversationResult` from
`../plugin/conversation.tsx`. Pass the selected four-field target, current
account DID as me, DID-to-handle map as handles, verified writer boolean,
and run(request) returning a Promise of the **unchanged CLI JSON** below.
Reject on failure. Omit absent request fields. Do not wrap results or pass shell strings.

```ts
type Target = {space:string, repo:string, collection:string, rkey:string}
type Base = {me:string, target:Target}
type ConversationRequest = Base & (
  | {action:'read'}
  | {action:'ask', to:string, text:string, approval?:string}
  | {action:'reply', text:string, approval?:string}
)
```

1. Match me and target.space to the active verified profile on every call.
   Strictly validate request keys and values. Derive ID via recordId(target)
   in src/collaboration.mjs. Use fixed argv and private stdin for exact text.
2. `read ID` returns `{untrusted:true, automaticSharing:false, space, item}`.
   For ask on a thread run `ask ID TO`. For a message or Git link resolve
   threadId via fresh read and use `ask THREAD_ID TO`, appending ID as a
   citation for messages only. Reply uses `reply ID` on an addressed question.
3. Require verified write access for both actions. Omit --approve for preview.
   Return `{untrusted:true, automaticSharing:false, space, preview:true, writer,
   audience:"All Space readers", readers, draft, sources, approval}`.
   Item and sources use the CLI read item format, draft is the pinned message.
4. Only on a separate approved request append `--approve DIGEST` with the
   supplied 64 lowercase hex characters. Return `{published:true, id, ref}`.
   Never generate an approval on the caller's behalf or retry automatically.
   Clear the component when authorization is lost or the profile changes.

## Using the controls

Writers can ask in the selected thread. Choose a reader by handle.
Expand the exact draft to verify the recipient DID if a label is ambiguous. The initial suggestion is the selected record's
repository if different from yours. A message adds a pinned citation.
A Git link selects its thread only. To answer, select a complete question
addressed to you and choose Reply. Preview shows the pinned outgoing
message and current readership. Expand the sources to inspect remote text.
Edits discard approval. The server accepts a preview once within five minutes
on the same connection and checks the current snapshot and audience again. Only **Approve and publish to Space** submits.
If confirmation fails, refresh history before retrying. Future members may
see earlier records and former members may retain copies.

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
