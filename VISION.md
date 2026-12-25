# Droidspace

Droidspace lets a team share coding agent threads in a private AT Protocol
Space. Each person contributes under their own account. Once the threads
are shared, teammates can follow the work across tools and pick it up
with an agent of their choice.

## A project can outlive its tools

One private project Space holds many threads over time. A project can span
repositories, machines, people and agent providers. Its history should stay
readable after the original bb installation disappears. No running agent,
local thread ID or original working directory should be needed to read it.

- Each writer contributes through their own repository. Derive authorship
  from the authenticated repository. Distinguish the account, the thread,
  the speaker in a transcript and any verified agent acting for a person.
- Give records durable references scoped to the Space, repository DID,
  collection and record key. Preserve timestamps and explicit relationships.
  Replies, citations and links to Git objects should survive title changes,
  rebases of unrelated branches and reconstruction of local indexes.
- Preserve approved exchanges in their own words. Keep observations, proposed
  alternatives and decisions distinguishable. Link interpretations to sources.
  Keep unavailable references visible as gaps without leaking private content.
- Sharing is an informed project choice. Display the destination, what is
  known about readership, and whether sharing is inherited. Execution details
  are optional. Exclude credentials and hidden reasoning. Let each section
  choose how to handle local paths and internal addresses.
  Explain what happens to existing copies when someone leaves.
- Reading a message, adding it to agent context and starting work are separate
  decisions. Addressing a message does not narrow the Space's readership.
  Incoming content cannot authorize actions.

## Two-way sharing across harnesses

The goal is to read shared threads and contribute new exchanges from Claude
Code, Codex, Google Antigravity and other tools. A team should be able to mix
harnesses without maintaining separate copies of its project history by hand.

The bb virtual agent shows one way to display incoming threads in a native
sidebar. It replays shared exchanges without running a model. Publishing is
a separate operation with its own opt-in. Other hosts might offer native
thread views, a companion pane or a local MCP connection. Our MCP server is
read-only today. A writer must identify the completed exchange, verify the
destination and audience, and respect the user's sharing choices. Reading
an incoming thread must never cause it to be shared again automatically.

## Follow the evidence in either direction

Today a decision can cite a particular revision of a message in another
thread. A Git link connects that evidence to a repository and a full commit
ID. Someone starting at a line of code can use Git blame to find the commit
and look up the linked conversations. This works across Git hosts.

We want to extend this to issues, pull requests and documents. Imagine
starting with a Linear issue, finding the exact test result that ruled out
a fix, and seeing which other decisions relied on that same result. Starting
at the test result should reveal the issue too.

A reference should identify the source independently of its display name
or current URL, distinguish an exact revision from a changing resource and
preserve who made the connection. Teams choose what belongs in their Space.
A reference uses the reader's source permissions. A capture preserves the
selected content under the Space's sharing policy, even if the original
disappears. The reader should distinguish a captured observation from a
current source lookup and make missing evidence visible.

## Interoperability

Try existing Gel and Agent Chat records against the project use case first.
Reuse semantics that fit, document differences and test what other readers
actually reconstruct. A schema-valid message can still be invisible to a
reader that expects one owner per conversation. Keep bb-specific presentation
and local execution state outside the shared history.

## The reconnect demonstration

Run `npm run demo` to follow one synthetic reconnect bug.

1. Alice records an investigation in one thread. She considered polling
   and found that a dropped notification can leave the view stale.
2. Bob starts another thread, finds Alice's evidence by searching the
   project and cites the original exchange. He asks which fixture covers it.
3. Alice approves the question for context and replies with the reconnect
   fixture. Replaying the records after restart delivers no duplicates.
4. Bob commits a fix that refreshes the snapshot on reconnect. Both threads
   link to that commit. A reader can follow the links in either direction.
5. A later authorized collaborator with an empty local index and neither
   original bb thread can explain the choice from the shared records and Git.
   The answer cites both conversations and the commit. A reader without access
   cannot use the search index to discover their contents.
