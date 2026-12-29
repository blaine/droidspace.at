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
unavailable. The reader rejects mismatched pins. If everything by a former writer is hidden,
the page says how many accounts that concerns, and the owner also sees which. Use **Reload**
for new contributions or **Refresh** to recheck project membership and setup.

## Remove somebody, and choose what becomes of their records

Only the owner of a Space can do this. **Remove** and **Make reader** open a review. If the account
[agreed to it](#agree-that-it-can-stay-readable-or-take-that-back), you choose there:

- **Keep it readable** is chosen at first. Everyone who can read the Space still sees everything that
  the account shared, but people with an older version of Droidspace see none of it.
- **Hide everything** shows what disappears, and which decisions of others lose messages about them. Read
  those pairs, because one can be a correction. You can't undo this yourself.

If nothing can stay, the review says why. If only the agreement is missing, **Copy link to agree** gives
you a link for that person. Send it before you remove them, because they can only agree while they can
still share.

Below the members, **Can no longer share here** lists everybody who shared something and lost access.
**Hide everything…** there hides what is still readable, all of it and not single records.
[The rules, and what can fail](interfaces.md#what-the-owner-decides).

## Agree that it can stay readable, or take that back

What you share in a Space can stay readable if you are removed or made a reader, but only if you
agreed to that. [What it means](interfaces.md#agree-that-it-can-stay-readable). The page for it is

```
https://YOUR_CONSOLE/#agreement=at%3Aspace%2Fdid%3Aplc%3AOWNER%2Fat.droidspace.project%2FKEY
```

with the address of the Space, encoded for a link. bb opens it if its own sign-in can't save your
agreement. The page of a Space links to it too, also if you can't open the Space any more, and so
does **Manage connection** in bb's settings. These links begin with `#take-back=` instead of
`#agreement=`, so **Take back my agreement** is chosen first.
Choose **Agree** or **Take back my agreement**, and sign in with your handle.

- **You read what it does before you decide.** Agreeing shows the whole text and how many items it
  covers. Taking it back says what gets hidden, or that nothing changes yet.
- **It also works after you were removed or made a reader.** Then **Hide everything I shared…** takes
  your agreement back. You can't undo that.
- **The sign-in is only for this.** It can read the Space, and either store your agreement or delete
  it. You are signed out right afterwards, or after ten minutes if you do nothing. If your account's
  server doesn't confirm that, the page says so. The console keeps nothing of it. If you have a Space open in this browser, it stays open.
- **It shows only what concerns you:** where you stand, how many items you shared, and which kinds of
  records you described. It can't show whether the owner has hidden what you shared.
- **If you came from bb,** go back to it. Paused sharing goes on by itself within about half a minute.
  Preview a message again that you were about to share.

To take back single items, use [the command line](cli.md#5-take-back-what-you-shared).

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

### Large Spaces

Opening the largest Space takes about ten seconds of work. The console does it in short
steps, so others hardly notice. After half a second of work a read counts as large, and
only one large read works at a time. The others wait in line:

- Each person has one place, however often they reload. Whoever closes the page, signs out
  or loses their session leaves the line at once.
- A place is for work. A read that spends less than a quarter of its time there on work, such
  as while a server answers slowly, makes room for those who wait.
- After a wait, the console checks the session again. Right before it sends a large answer,
  it asks the Space's server once more who may read. If that changed, nothing is sent.
- A read waits at most one minute in line and takes at most two minutes in all. Then the
  page says that the console is busy, and to try again in a few minutes.
- Time in line, and time in which the console was busy with something else, doesn't count
  against a writer's server. So nobody is called unavailable because the console was busy.

If you run a proxy in front of the console, let it wait at least 130 seconds for
`/api/history` and `/api/quote`. The page waits as long.

`node scripts/measure-console.mjs` shows how long everybody else on a console waits while
somebody opens a large Space, on one machine and with invented data. Run it before and
after a change to how Spaces are read. The digests of the answers have to stay the same.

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

Each of these checks gets its own credential and decides on access again. The session keeps
the commit of the owner's records and the member list from its last check, never the records.
If the commit is still the same, the owner's records aren't loaded again. After any failed
request, and when the session ends, both are gone. Opening history or a citation doesn't use
them.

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
