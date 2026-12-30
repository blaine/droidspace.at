# Word search

A tiny search service for one Space. It shows how a search service of your own can suggest records to
the people of a Space without getting any say in what they read. This one compares whole words, which
`droidspace search` does better by itself. Replace [words.mjs](words.mjs) with what you want to try,
such as synonyms, another language or embeddings.

[service.mjs](service.mjs) and `words.mjs` import nothing from Droidspace. The service needs only the
command `droidspace documents` and one kind of request. Both are described in
[A search service suggests, and the Space decides](../../docs/interfaces.md#12-a-search-service-suggests-and-the-space-decides).

> **The service holds a readable copy of everything that its account can read in the Space.** Ask the
> people of the Space before you start one, and run it only on a computer that they trust with that.

## Start it

1. Create an account of its own for the service, and let the owner of the Space
   [invite it as a reader](../../docs/cli.md#2-invite-a-writer), with the role `reader`. It can't write
   anything. Everybody who shares from bb is asked to confirm the new reader first. Until then their
   sharing is paused.
2. Sign in with that account and the role `reader`:

   ```sh
   droidspace --profile word-search login "$PDS" "$SPACE" reader
   droidspace --profile word-search documents
   ```

3. Choose a DID for the service. It has to be another one than those of the Space's members, and it
   needs no account. For a try on your own computer, `did:web:` with any name of a domain that you own
   is enough.
4. Write `settings.json` for the service:

   ```json
   {
     "space": "at:space/did:web:owner.example.org/at.droidspace.project/example",
     "service": "did:web:search.example.org",
     "command": ["droidspace", "--profile", "word-search"],
     "port": 8787,
     "minutes": 3
   }
   ```

5. Run `npm install` and `node service.mjs settings.json` in this folder. It listens only on this
   computer. For others, put a server with HTTPS in front of it that writes no log of the requests.

Then everybody who wants its suggestions [names it on their own
computer](../../docs/memory.md#ask-a-search-service-too).

## Try it without an account

A [practice Space](../../docs/practice.md) has invented people on servers of this computer. Name the file
before you start it, because the practice Space does the searching:

```sh
DROIDSPACE_SEARCH=/tmp/search.json npm run practice -- /tmp/practice
```

Then write `/tmp/search.json` [as described](../../docs/memory.md#ask-a-search-service-too), with the
`url` `http://127.0.0.1:8787`. In `settings.json`, use `space` and `plc` from
`/tmp/practice/practice.json`, and as `command` the reader of the practice Space:

```json
{ "command": ["/tmp/practice/checker/droidspace"], "plc": "http://localhost:…" }
```

## What it does with its copy

- It asks for the list every three minutes, and keeps it only in memory. What isn't on a new list is gone.
- If the account can't read the Space any more, or the Space is gone, it deletes everything at once.
- If a list can't be read, it answers from the last one for 24 hours at most. The same goes for the
  records of a single writer whose server doesn't answer. Somebody may have withdrawn them meanwhile.
- It stores no question and writes none down.

The tests are [word-search.test.mjs](../../test/word-search.test.mjs), and
[search-network.test.mjs](../../test/search-network.test.mjs) with real account servers on this computer.
