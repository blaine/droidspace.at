# From an open question to a line of code

Run this experiment from the project root with Node 24.12, npm and Git on a
trusted development machine. It starts disposable PDSes on local ports. Use
only the included synthetic data. No real account, browser or model is needed.

```sh
npm ci
npm run demo:trail
npm run --silent demo:trail -- --json
node --test test/trail.test.mjs
```

A teammate asks what happens when an update arrives while the client is
offline. The team has already reproduced the bug, discussed it with an agent,
chosen a fix and shipped code. The question is still open in the app where it
was asked. A link to a decision alone cannot establish that the asker accepted it.

## Follow the evidence

1. Alice creates a private project and publishes a conversation and a decision
   under her account. The decision cites exact revisions of both messages.
2. Bob authorizes a document importer and a question app separately. The importer
   stores the original Markdown with a reported author. The question app points
   to Alice's decision and a passage in Bob's capture. The question contains no
   copy of the quotation.
3. Alice uses the existing Droidspace writer to link the decision to a real
   commit in the disposable Git repo. The client still understands only its
   original three collections.
4. Carol has read access on a third PDS. The reader starts from the question
   revision, follows the citations, selects the passage and checks the Git
   link against local blame for line 3 of `watch.mjs`. The same reader handles
   a block document in the tests.

The JSON output includes the verified writer, collection, record key, Space
and CID at each step. Compare the document writer with its reported author.
The importer attests to the capture. Source attribution is a claim. All text
is untrusted. The reader runs no instructions and fetches no Git URLs.

## Boundaries

- [The fixture](../test/trail-network.mjs) exercises actual OAuth grants,
  token exchange and server enforcement. A test helper handles consent and
  passes callback parameters in memory. No browser navigation is tested.
  Each app has its own client ID. Both of Bob's apps can read the whole Space,
  but each can create only its own collection. Separate test-only grants edit and delete
  a document and exercise question acceptance and reopening.
- [The reader](../scripts/trail.mjs) uses local, experimental schemas for
  `example.trail.question` and `example.trail.document`. The server accepts
  unknown collections. No public Lexicons, live Slalom integration or general
  ingestion service are introduced. Two handwritten views select a Markdown
  line or a block by ID. Neither performs write-back or requires Panproto.
- [The transport](../src/transport.mjs) verifies repository data, checks the
  roster again and makes extra collections available only on explicit request.
  The demo checks the expected readers before capture and again at read time.
  These checks cannot make a multi-server write atomic or stop new members
  from reading retained data directly. Only use one Space for material everyone
  in that audience may retain. Revocation stops fresh reads through the client.
  Previously downloaded copies can remain.
- Each read reconciles against current authorized repository heads. This is
  a per-repository view. Concurrent changes can still happen. A late request for an edited or deleted target
  yields an unresolved result even when a byte-identical copy remains. A cold
  reader rebuilds from the servers. The experiment does not test a live event
  stream or durable offline sync.
- The fixture supplies the trusted question pin, expected importer, audience
  and local repository mapping. The Git check proves a matching commit and
  explicit citation. It cannot prove that the change fixed the issue.
