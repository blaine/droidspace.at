# Droidspace project console

Create a private project, review membership changes, [browse shared
history](../docs/browser.md) and give each teammate a link and setup instructions.
A hosted console runs at [droidspace.at](https://droidspace.at). One console can
serve multiple projects. A browser session manages one account and one project at
a time. Signing out leaves the Space on the participating Personal Data Servers
(PDSes).

**Use a console operator you trust with project history.** The web client
requests read access to the policy and membership collections and requests
management for the owner. Our test PDS returned conversation records in
the same repository pull. Membership views discard them. The history panel
reads and displays them to authorized members. Neither prevents an operator
from reading them. Use dedicated accounts and synthetic data for evaluation.

## Search a Space

Open a Space. Under **Search this Space** is one box for messages and for records
of apps and linked sources. Enter words, the name of an account, a repository or a
commit ID, or paste a citation. While the box is empty, conversations, decisions and
the other lists stand below it. Follow links from there. **Reload** requests a
fresh authorized snapshot. Hiding the tab clears the display. While open, the
console rechecks access every 30 seconds. Source records and lens changes appear
on reload.

Open **Lenses** for mapping provenance and availability. The [owner's
catalog selections](../docs/catalog.md) are picked up on the next read.
The console never accepts a release from an arbitrary writer automatically.

Records from apps and linked sources aren't messages, so the lists leave them
out. **Sources** says how many each app has shared, and **Show them** lists them.
An empty list says when the Space has such records. If they can't be read, for
example because they are too large, the page says that a search doesn't find
them, and messages stay readable. An app that has shared records but sent no
report of a run says so on its card.

If the owner's choice for an app holds back part of a record, the console never
receives those words. The record says which passages are held back. A pasted
citation of such a passage says so too, which needs one request to `/api/quote`,
because the display has no trace of the passage itself.

The operator can set `DROIDSPACE_LENSES` before startup to an absolute path
to a [reviewed JSON file](../docs/lenses.md). Its mappings apply across
all authorized projects on this console. No browser upload is involved.
Without a file, the explorer includes Droidspace, built-in source
connectors and enabled project lenses. For an offline sample, run
`npm run demo:memory -- --html juniper.html` from the checkout root.

## Manage sources

Open a Space as its owner and choose **Sources → Manage sources**. A
console operator decides which items are available. The browser never
needs a source token, profile name or command line. Ordinary members
find shared records under **Search this Space**.

- **GitHub** offers ongoing sync for one repository per Space. Select
  **New and changed conversations** to skip the existing backlog, or
  explicitly include it. Review the GitHub account, repository, writer,
  readers and scope before connecting. Newly visible threads and edits
  can import earlier text without another review. Sync runs after sign-out.
- **Linear, Notion and Slack** offer one-time links. Choose an item, a
  shared message and how much to share. Reference only is the default.
  Review the complete record before sharing. Optional Linear comments
  and Slack threads can include additional contributors. Choose **Reload**
  under **Search this Space** to find the result.
- **Sync now** runs another GitHub batch. The panel shows the last
  completed run, imported conversations, outstanding items and failures.
  Refresh status to check for scheduled changes. If access, audience or
  the mapping changes, check the connection before retrying. Disconnect
  and reconnect to review a changed scope. Existing copies stay in the
  Space. A write in progress can finish during disconnect.

### Manage independent Space apps

[Space apps](../docs/apps.md) run under their own operator. The console
discovers their offers from the Space. To enable **Review app** and
**Disconnect app** on a trusted console, sign in once on that host as
the Space owner with the dedicated `manager` role. Add one entry in
`DROIDSPACE_INTEGRATIONS` per managed Space, without an `items` field.

```json
[
  {
    "space": "at:space/did:web:team.example/at.droidspace.project/maps",
    "kind": "manager",
    "profile": "maps-manager"
  }
]
```

The console needs no per-app registration, worker login or GitHub credentials
for these apps. Keep the manager profile private. It can change app and
lens selections. Without it the dashboard can inspect offers and status,
and the owner can use the CLI instead. Every reader can see each app's
status and last reported run under **Apps** below the search box. The console-hosted connectors below
operate independently. Avoid running two sync jobs for the same repository.

### Configure a trusted console

This is an opt-in preview. Without configuration the panel lists available
integration types but cannot run them. Use a trusted operator and isolate
teams with different credential boundaries in separate processes and OS
accounts. The service account's source permissions apply to **everyone
who can manage the configured Space**. The operator must be authorized to
show the selected source material to the owner and share it with the Space.
A thread or channel can change after provisioning. Use dedicated accounts
with limited access, and keep tokens and profile files outside the checkout.

As the service OS user, prepare a distinct Droidspace writer profile for
each entry with the CLI. Follow [GitHub setup](../docs/github.md#set-up-the-project-once)
including publishing and enabling the bundled lens and signing into
`gh` on that machine. Use role `source:at.droidspace.source.github`.
Skip the CLI repository connection and watch process. For one-time links
use roles `linear`, `notion` and `slack` with the corresponding service
credential in the console environment. See [Linear](../docs/linear.md),
[Notion](../docs/notion.md) and [Slack](../docs/slack.md).

Set `DROIDSPACE_INTEGRATIONS` to the absolute path of an operator-owned
JSON file outside the web root. Replace the example Space URI, exact
profile names and allowed selectors. Omit unused integrations.

```json
[
  {
    "space": "at:space/did:web:team.example/at.droidspace.project/maps",
    "kind": "github",
    "profile": "maps-gh",
    "items": ["orchard/maps"]
  },
  {
    "space": "at:space/did:web:team.example/at.droidspace.project/maps",
    "kind": "linear",
    "profile": "maps-linear",
    "items": ["MAP-42"]
  },
  {
    "space": "at:space/did:web:team.example/at.droidspace.project/maps",
    "kind": "notion",
    "profile": "maps-notes",
    "items": ["10000000-0000-4000-8000-000000000010"]
  },
  {
    "space": "at:space/did:web:team.example/at.droidspace.project/maps",
    "kind": "slack",
    "profile": "maps-chat",
    "items": ["https://example.slack.com/archives/CEXAMPLE/p1796126400000001"]
  }
]
```

Use one entry per Space and kind, up to 100 selectors per entry. Restart
to load changes. Profiles are checked against the exact Space and role
at use. The browser's ordinary OAuth scope is unchanged. Review keys
last two minutes and can be confirmed once by the same session.

Run one console process. GitHub runs immediately after connection and
checks for a due batch every minute, at least five minutes after the
previous pass. See [sync limits](../docs/github.md#progress-and-recovery).
Server state is stored in a private `.dashboard-sync` file beside the
profile, independently of CLI sync. A restart resumes saved connections
subject to fresh access checks. Removing a configuration entry prevents
scheduling but leaves its state on disk. Disconnect before retiring or
reassigning a profile. Include the repository's `lenses/` directory when
packaging the console.

## Try the whole flow locally

From the source root with Node 24.12 and npm 11, run

```sh
npm ci
npm run web:demo
```

Open the printed URL on the same machine. The demo starts three disposable
PDSes. Everyone who can reach the demo can act as any of the test accounts.
Keep it on loopback. Never publish the port.

For a prepared integration demo, choose **Manage**, select Alice and enter
the key `sources`. Open **Manage sources**. Include existing conversations
to import the sample GitHub issue. Link a Linear issue, Notion page or
Slack thread to the reconnect conversation. This demo uses invented
responses and in-memory state. It ignores hosted integration configuration.

To start from an empty Space instead, follow these steps.

1. Choose **Create**, continue as Alice with key `garden` and confirm
   **Create private Space** after checking the account and destination.
2. Choose Bob as a writer. Review the proposed change and confirm. Copy
   Bob's invitation link from the list.
3. Open the link in a private window on this machine. Choose Bob and
   check the membership. In Alice's window, change Bob to reader and
   refresh Bob's view. The current roster determines access.
4. Remove Bob, refresh again and check the unavailable state. Press Ctrl+C
   in the terminal to stop the demo and discard all synthetic accounts.

## Host a team preview

Use a **dedicated HTTPS origin** on a server you control. Choose a trusted
team and a short list of publicly reachable HTTPS PDSes with Spaces and
OAuth. This release does not provision accounts, run a production PDS or
provide tenant isolation. Review [the known dependency advisory](../SECURITY.md)
before deployment. The pilot should be access-controlled at the edge.

Run as an unprivileged account from a clean source release. No app password,
client secret or database is required. A
[saved Spaces file](../docs/federation.md#configuration) is optional. Replace the
example origins. Omit paths, trailing slashes and custom PDS ports.

```sh
npm ci --omit=dev --ignore-scripts
export DROIDSPACE_ORIGIN=https://projects.example.org
export DROIDSPACE_PDS=https://pds.example.org,https://pds.example.net
export DROIDSPACE_PORT=3476
npm run web
```

The process listens on IPv4 loopback. Terminate TLS on the same host and
proxy to that port. Keep the original Host header, request path, query,
Origin and cookies intact. The configured origin must match the browser
exactly. Choose a dedicated hostname because the service uses secure
host-only cookies and HTTP Strict Transport Security.

- Allow public HTTPS GET access to `/oauth/client/*.json` for PDS discovery.
  Include this exception if using a VPN or identity-aware reverse proxy.
  Protect the remaining UI and API routes with a team access policy.
  The user's browser must be able to follow the redirect to
  `/oauth/callback` with query parameters and session cookie intact.
- Disable caching, request body logging, URL logging, tracing and analytics.
  Metadata URLs encode a key or Space reference and role. Callback queries
  contain authorization data. Treat screenshots and invite links as private.
- Rate-limit login and session creation at the edge. Keep one process per
  origin. Opening the page uses no session. The process holds at most 128
  unfinished sign-ins and 128 signed-in sessions. Sign-in must finish in three
  minutes. Access to a project lasts
  thirty minutes. Membership review expires after ten minutes and can be
  used once. A roster change invalidates an outstanding review.
- The page `/#agreement=SPACE`, or `/#take-back=SPACE`, is the only one on which somebody who
  doesn't own a Space writes: they
  [agree that what they shared can stay readable](../docs/browser.md#agree-that-it-can-stay-readable-or-take-that-back),
  or take that back. Its sign-in has only that one permission, beside reading the Space. No other
  route can use it, it isn't saved in `DROIDSPACE_DIRECTORY`, and it ends after the action or after
  ten minutes.
- Set `DROIDSPACE_DIRECTORY` to a writable SQLite path to keep account sign-ins
  for up to 30 days, including across restarts, and to list the Spaces each
  account has opened. The file holds account DIDs, Space addresses, account
  servers, roles and session digests. It holds no OAuth tokens or history.
  Signing out ends the session and leaves the list of Spaces.
- `GET /build.json` is public. It reports the version, a digest of the running
  source and, for a packaged console, the source commit.
- Graceful shutdown and expiry attempt session revocation. A crash drops
  local session state. If in doubt revoke the app at the PDS. Restarting
  the console requires browser sign-in again, or only a new authorization for
  each project if account sign-ins are saved. The separate bb login and project
  records are unaffected.

## Remote plugin authorization

Roll out the updated console with the plugin. Direct creation and joining
require `POST /pair/start` and the updated OAuth metadata. This endpoint
accepts only a handle, checks its PDS and issuer and returns a one-use
registration secret to the bb server. It opens no dashboard session and
grants no membership. Keep requests, bodies and callback URLs out of logs.
The plugin keeps OAuth credentials locally after user confirmation. Only
direct creation requests management permissions on the account’s own Space.
For a web invitation, the recipient chooses their own trusted hosted bb
server. The browser remembers the last chosen hostname on this device.
The fragment carries only a Space and role to the panel. Local users can
paste the invitation in bb. Serve `/landscape.js` alongside `/app.js`.

Route the public GET paths under `/pair/client/` and the
callback, done and failed pages under `/pair/` to the console. Permit
server-to-server JSON POSTs to `/pair/start`, `/pair/claim`, `/pair/collect`, `/pair/register` and
`/pair/poll` without the browser access gate. Do not add cookies or Origin
headers to those requests. Keep the console UI and /api routes protected.
Use the same single process, HTTPS and rate limits for all routes.

The [existing Space picker](../plugin/README.md#connect-a-remote-bb-server)
uses an expiring setup link issued by the authenticated console after it
checks membership. The link contains a random code in the fragment and
must stay private. Hosted bb opens a separate tab with a digest in the
fragment. The sending tab checks the referring getbb.app origin, displays
the server, Space and matching characters for review, then submits a
CSRF-protected confirmation. The original bb tab retains the random proof
in session storage. Its server can redeem the transfer once during the
original three-minute lifetime, even when the tabs run at different times.
The dashboard rejects redemption after sign-out or switching Spaces.
Self-hosted bb uses the fixed local-bb marker and a suppressed referrer.
The plugin server derives the collection proof from a per-process key
and a random tab token. The browser must enter the code shown in bb.
The code helps the user match tabs. It does not authenticate the local
network or hostname. Use a trusted bb connection and prefer HTTPS.
The older popup flow remains available to existing clients. The dashboard
and OAuth pages keep same-origin opener isolation.
The plugin obtains a separate secret with that code,
starts its own authorization request and polls for the one-use callback.
The broker briefly holds authorization codes. It cannot exchange them
without the plugin's PKCE verifier. The browser management session remains
separate and still requires a trusted operator. This flow does not enable
automatic sharing or grant membership.

## Quick updates

A Space's server can tell an HTTPS address that a Space changed. Most bb servers
have no public address, so a hosted console takes these notifications and bb asks
it whether anything changed. Then bb reads the Space itself, with its own access.

| Route                                              | Caller             | Purpose                                                 |
| -------------------------------------------------- | ------------------ | ------------------------------------------------------- |
| `POST /notify/token`                               | bb                 | Get a token for one Space                               |
| `POST /notify/wait`                                | bb                 | Wait up to 25 seconds for a change to at most 16 Spaces |
| `POST /xrpc/com.atproto.space.confirmRegistration` | the Space's server | Check that this console issued the token                |
| `POST /xrpc/com.atproto.space.notifySpaceUpdate`   | the Space's server | Report a change                                         |

- Route all four to the console without the browser access gate. They refuse
  requests with cookies, an Origin header or a query. Give them their own rate
  limit, because all notifications from one Space's server come from one address.
  A proxy must allow a response to take 30 seconds. If it doesn't, bb asks for
  shorter waits.
- The console keeps a digest of each token and a number that goes up with every
  change. It holds these in memory only, at most 4,096, and drops one after
  10 minutes without a waiting bb. When all places are taken, it drops the one
  unused for longest, and that bb checks its Space once more. At most 256 requests
  can wait at once. Further ones get status 503 and bb tries again later.
- Let one address hold only a few requests to `/notify/` open, or a stranger can
  take every place. droidspace.at allows 16. More bb servers behind one address
  check every minute. Don't limit the two `/xrpc/` routes this way.
- The console can see that a Space changed, which account wrote, when, and the
  addresses of the bb servers that wait. It neither logs nor stores any of that.
  It gets no access to the Space and never sees message text. Someone with a
  stolen token could only make bb check once more.
- Nothing depends on these routes. When the console is unavailable, bb checks
  every minute.

## First real project

Choose **Create** and review the requested permissions at your PDS. Check
the signed-in DID before creating anything. The owner can return through
**Manage** using the original key. An unavailable roster can also mean a
network or policy problem. Verify the account before trying creation again.

Invite a collaborator by handle or DID. Check the resolved DID with the
person independently before confirming. Access starts when the grant is
confirmed. The invitation link contains the Space and suggested role in
a URL fragment. It carries no access token and can be copied after the
grant. Guests opening an invitation on the web verify their account and
current readers before choosing **View shared history**. If the role differs,
ask for a new invitation. The web view is read-only for guests. Writers can
contribute in bb. A reader can see the roster and available previous history. Removal
can hide a writer's records. Previous copies may persist. See
[hosting and recovery](../docs/hosting.md).

The invitee signs in at their own PDS. Under **Connect bb**, choose
**Copy agent instructions** and paste into a private coding agent thread
on the intended bb server. The agent needs a trusted source release.
**Review agent instructions** shows the full prompt and offers a JSON-only
version for tools. Both include the account DID, project address and a
profile name. Keep those details within the team. The handoff grants no
access. Treat copied commands as untrusted until you verify the origin,
account and project. Leave sharing off until the connection is verified.

For manual setup, expand **Set up manually** and review the generated
commands before running them on the bb server. A separate OAuth
session gives bb reader or writer access. Even the owner's plugin needs no
management grant. Compare the doctor output with the expected account and
audience before copying the connection JSON. It contains a local profile
name, account DID and Space reference. Browser credentials stay out of bb.
If the server is remote, [forward the callback](../docs/hosting.md#remote-bb-servers).
Follow the [bb guide](../plugin/README.md) to enable sharing explicitly.

## Acceptance checks

Run `npm run check` with development dependencies installed. The HTTP tests
exercise real PDS authorization and account changes using loopback discovery.
The browser demo tests the same management endpoints with synthetic identities.
For a new deployment verify public metadata discovery, interactive sign-in,
member invitation, account mismatch, removal and sign-out from two separate
browsers. Test one synthetic shared exchange in each direction before using
real project data. The production DNS, TLS proxy and PDS configuration need
independent validation.
