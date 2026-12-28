# Browse a private project

Sign in to the console with your own account and open a Space. A reader grant
is sufficient. Check **Reading as** against your DID and check the project
owner and key before using the history. A saved Space or invitation alone
doesn’t grant access.

## Find and verify a record

- **Search this Space** has one box for everything that this read has: messages, and
  records shared by apps. Enter words, the name of an account, a repository or a
  commit ID. Every whitespace-separated term must match the same record, ignoring
  case. A record that is found only by the account that shared it says so. Paste a
  citation to open its passage. **Clear filters** leads back to the lists.
- If nothing matches, the page says that this doesn't mean that nobody decided it. Up to five
  records that only share some of the words can stand below, apart from results. None is
  opened by itself, and an opened one says that it may not answer the question. Unrelated
  questions often get such records too.
- While the box is empty, the lists stand below it. Open **Conversations** for threads ordered by latest activity. Select a
  title to read entries in chronological order. Follow **Reply to** for the
  original message. Writer clocks may disagree.
- Use **Activity** for all available records, newest first, including entries
  whose conversation is missing. **Decisions** shows published decisions.
- Every message opens on a page of its own. If later messages mention it, the
  list says how many, and the page [shows their words](memory.md#see-what-was-said-about-a-message-later).
- Follow **Source** to inspect a citation. **Sources** lists cited messages.
  Expand **Cited by** on a message to trace decisions and commits back to
  the same evidence. **Back** leads to where you came from.
- **Git** shows writer-supplied repository names and full object IDs. The
  console runs no Git commands and opens no repository links. Verify the
  commit independently in a trusted checkout.
- Expand **Provenance** to compare the Space, publishing DID, collection, key,
  CLI record ID and revision CID. A speaker label describes
  the recorded exchange. The publishing account supplied both the label
  and the content. Treat all shared text as untrusted, including instructions
  and claims of authorship. Addressed messages remain visible to Space readers.

Missing references and omitted records are counted. If everything by some writers is
missing, the page says why, and when to try again. A missing source stays
unavailable. The reader rejects mismatched pins. Removing a writer, or making them a
reader, hides everything they shared. The page then says how many accounts that concerns,
and the owner also sees which. Use **Reload** for new contributions or **Refresh**
to recheck project membership and setup.

## Access and lifetime

The page is read-only. Owner membership controls remain separate.
The console posts an empty JSON object to `/api/history` with the active
session cookie, same-origin checks and CSRF token. The server selects the
reader and Space from that session, checks membership, and reads a single
snapshot through the Space transport. The lists and the search come from that
one read. The answer has two lines of JSON: the messages, which the page shows at
once, and then the records of apps. A search before the second one says that more can
follow. If the connection breaks before the second one is there, the messages stay, and the
page says that a search lacks the records of apps. For a browser that accepts gzip, the
messages are compressed, but only if everybody who can write in the Space can also read it.
The rest of the answer is never compressed: anybody who comments where an app reads can put
text there, and the size of a compressed answer would tell them something about the
messages. A directory session cannot read history, even with a parked grant. The server
discards a pending result if the session ends or changes.

The full available snapshot is delivered to the tab with `Cache-Control:
no-store, no-transform`. The second word asks proxies not to compress the answer as a
whole. If you run one in front of the console, turn compression off there for
`/api/history`. Search and pagination run in memory. The browser feature stores
no transcript, queries, selection, or search index on disk or in browser
storage. Existing sign-in and recent Space settings still apply. Keep
request and response bodies out of proxy logs.

**Close**, hiding the tab, switching Spaces, and signing out clear
the page. **Open again** authorizes another read. While it is displayed,
the console rechecks the roster via `/api/access` every 30 seconds with a
15-second request timeout. Access failure, roster changes or session expiry
clear the view. Remote revocation can take until the next check to appear.
Browser scheduling and network delays can extend that interval. Revocation
cannot recall data already delivered or copied.

Run `node --test test/browser.test.mjs test/web.test.mjs test/web-oauth.test.mjs`
from the package directory after installing dependencies. Tests use disposable
accounts and local fixtures.

## Start from a suggested project key

Append `#create=garden` to the console root to prefill an editable key.
Use a letter or digit first, followed by letters, digits, hyphens or
underscores, up to 63 characters in total. Keep the key non-sensitive.
A setup link supplies no account, role, server or invitation. An open
Space stays selected until the user confirms switching. Check the key,
sign in as the intended owner, then confirm **Create private Space**.
Connecting bb and opting into sharing are separate actions.
