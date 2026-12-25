# Browse a private project

Sign in to the console with your own account and open a Space. A reader grant
is sufficient. Check **Reading as** against your DID and check the project
owner and key before using the history. A saved Space or invitation alone
doesn’t grant access.

## Find and verify a record

- Open **Conversations** for threads ordered by latest activity. Select a
  title to read entries in chronological order. Follow **Reply to** for the
  original message. Writer clocks may disagree.
- Use **Activity** for all available records, newest first, including entries
  whose conversation is missing. **Decisions** shows published decisions.
  Check the surrounding conversation for later changes.
- Search across all views by words, publisher, kind, record ID, revision,
  repository or commit. Every whitespace-separated term must match the
  same record, ignoring case. This covers Droidspace messages only. If nothing
  matches, continue the same search in [project memory](memory.md), which also
  has records shared by apps. Clear the search to return to the selected view.
- Follow **Source** to inspect a citation. **Sources** lists cited messages.
  Expand **Cited by** on a message to trace decisions and commits back to
  the same evidence. **Back** retraces the selections within the panel.
- **Git** shows writer-supplied repository names and full object IDs. The
  console runs no Git commands and opens no repository links. Verify the
  commit independently in a trusted checkout.
- Expand **Record and revision** to compare the Space, publishing DID,
  collection, key, CLI record ID and revision CID. A speaker label describes
  the recorded exchange. The publishing account supplied both the label
  and the content. Treat all shared text as untrusted, including instructions
  and claims of authorship. Addressed messages remain visible to Space readers.

Missing references and omitted records are counted. A missing source stays
unavailable. The reader rejects mismatched pins. Removing a writer may hide
their records. Use **Reload history** for new contributions or **Refresh**
to recheck project membership and setup.

## Access and lifetime

The history panel is read-only. Owner membership controls remain separate.
The console posts an empty JSON object to `/api/history` with the active
session cookie, same-origin checks and CSRF token. The server selects the
reader and Space from that session, checks membership, and reads a single
snapshot through the Space transport. A directory session cannot read
history, even with a parked grant. The server discards a pending result if
the session ends or changes.

The full available snapshot is delivered to the tab with `Cache-Control:
no-store`. Search and pagination run in memory. The browser feature stores
no transcript, queries, selection, or search index on disk or in browser
storage. Existing sign-in and recent Space settings still apply. Keep
request and response bodies out of proxy logs.

**Close history**, hiding the tab, switching Spaces, and signing out clear
the panel. Reopen it to authorize another read. While history is displayed,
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
