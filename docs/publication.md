# Shared titles and publication receipts

The opening line of the first approved prompt can appear in conversation
lists for everyone with Space access. `sharedTitle(pair.prompt)` checks
the full text with the excerpt filter, collapses whitespace and shortens
the first line at a grapheme boundary. Suspicious or unusable input gets
“Shared conversation”. Filtering cannot identify every sensitive phrase.
Use only the eligible user text approved for that audience. Never supply
a local title, generated summary, reply, context, path, roster or metadata.
Render titles as untrusted plain text. The client creates a title only for
a new thread.

## Group integration

Create one `const receipts = publicationReceipts(bb.storage.kv)` per plugin
instance. Pass the trusted binding `b` (account DID, Space, project and
section) and the existing group turn key (shared thread key, colon and
16-digit padded request sequence). Keep the live start and completion
checks, excerpt validation, generation guards and final roster callback.

1. For a known exchange rejected before any send, call
   `await receipts.skip(b, turnKey, stage, reason)`. The reason is one of the
   fixed categories in `plugin/skip-reason.ts`. If the binding or request is unknown,
   keep the generic notice. Never search old turns to fill missing receipts.
2. Before the receipt, call `client.requireRoom` with what will be sent. It throws if the account
   owns the Space and has no room, so the exchange is **skipped** and nothing was sent.
   Immediately before append, require `await receipts.begin(b, turnKey, removed)`
   to return true. `removed` lists the categories the section's filter removed. Stop on false or storage failure. Recheck the current
   binding after awaits. A crash, timeout or error leaves **unconfirmed**.
   This includes cases where the write never reached the server.
3. After successful append call `await receipts.published(b, turnKey)`.
   **Published** means acknowledged or already present. For **verified**,
   expose the bound client's existing `history()` through the group adapter
   and call `await receipts.verify(b, turnKey, pair, await client.history())`
   with fresh authorized, revision-checked history and the exact approved pair, after filtering.
   Verification checks both records, writer, Space, thread, speakers, texts
   and reply edge. It also works directly from unconfirmed. A mismatch
   leaves the prior state unchanged. Never infer success from remote prose.
4. Notify the panel on changes. Use `await receipts.list(b)` only for a
   currently authorized matching binding. Discard stale async results on
   account or binding changes. Show state, local update time and turn number.
   Verification describes a past observation, with no guarantee of retention.

## Recovery

`publicationRecovery(state)` suggests checking history for published or
unconfirmed exchanges. Retry the authorized **read** only. Without the
approved pair, inspect history manually and leave verification unresolved.
For skipped exchanges, resolve eligibility or access and deliberately start
a new exchange if desired. No state authorizes resending, backfill, adding
context or starting a model. Never replay on restart, reconnect, eviction,
re-enabling sharing or restoring access.

The single local KV entry retains the 100 most recently updated receipts
across bindings, newest first. If there is no room for new shares, or the Space has stopped, one
receipt counts all exchanges of a conversation that were skipped for that reason in a row. It has
the time and turn of the last one, and `more` says how many came before it. Messages that no person
wrote have one such receipt for the whole conversation, and are never counted as lost. An exchange whose
start could not be checked gets a receipt too. If the write refuses an exchange before anything is
sent, `await receipts.refused(b, turnKey, stage, reason)` turns **unconfirmed** into **skipped**. Each stores a scope digest, opaque group
turn key including sequence, state and timestamp. A skipped receipt can add its
stage and a category such as `secret` or `local-path`, never the matched text. Other receipts
can list the categories removed before sending. These are linkable local metadata. No message, title, roster, error or content digest is stored.
Updates are serialized within one instance. KV provides no cross-process
lock. Missing or evicted receipts prove nothing. Preserve deterministic
record keys and server conflict checks.
