# Droidspace for bb

Switch between private AT Protocol project Spaces in bb. Opt individual
local projects into sharing through a new empty section. The built-in thread
list, grouping and drag and drop remain available.

## Check what you’re sharing

The line at the top of a thread says what happens to your next message. Above the message
box, the same stands in a word or two, such as **Sharing** or **Sharing paused**.

- **"Your next message and the answer go to Leo and Jo."** They can read it, unless a check
  or your filter stops it. If a parent thread's section applies, the line says so.
- **"Sharing is paused: your next message stays here."** The section was renamed. Sharing starts again
  by itself when it has its old name back. bb notices that within about five seconds, or
  within 30 if its own quick check fails.
- **"Sharing was paused when we last checked. Your next message stays here unless that has changed."**
  Other people can read the Space now, your account can't write to it, you
  [haven't agreed yet](#agree-to-what-stays-readable) to what stays readable, or the Space has
  stopped. The reason follows, and what starts sharing again. bb isn't told when that
  happens, so the next message can be shared before the line changes. To be sure that it
  isn't, move the thread to a section that doesn't share.
- **"Checking who can read this."** This is normal for a moment.
- **"We can't tell right now. Your next message may be shared."** The reason follows. To be
  sure that it isn't, move the thread to a section that doesn't share.
- **"Your next message stays here."** Nothing is shared from this thread.

It says what bb knew at its last look, about half a minute ago at most, or up to a few
minutes ago if a Space is slow. bb checks again when the agent gets your message, and that check decides.
**Published** means that an earlier copy exists, not that every message is in it. If bb knows
that a recent message of yours wasn't shared, the line says so. Open it for the reason, the readers
and more.

A message that the agent gets during a pause is never shared later. One that still waits in
bb's queue is checked only when the agent gets it, so it can be shared if the pause is over by
then. If you don't want a waiting message to be shared, take it out of the queue. A later
answer can still repeat what you wrote.

### Agree to what stays readable

Before you share anything in a Space for the first time, you agree that it can stay readable if you
are removed or made a reader. Nobody can do that for you, and the owner isn't asked. If you shared
there before this version, nothing changes. [What it means](../docs/interfaces.md#agree-that-it-can-stay-readable).

- **With a decision, a question or an answer,** the preview shows the text right above its button,
  which then says **Agree and share** or **Agree and publish**.
- **With automatic sharing,** the dialog that creates the shared section shows it. Your agreement is
  saved right then. If that fails, sharing stays off.
- **If sharing is on and you haven't agreed,** it pauses. That happens if you took your agreement
  back, or if sharing was on before the update but nothing had been shared. **Settings → Project
  sharing** shows the text, the projects that wait, and **Agree and go on sharing**. One agreement
  counts for all your projects in that Space.

**An automatic share never agrees for you.** Until you do, an exchange is skipped. It isn't sent
later, also not if you agree while the agent is still answering. A message that still waits in the
queue is only checked when the agent gets it, so it is shared if you have agreed by then.

If you connected this bb with an earlier version, its sign-in can't save your agreement. bb then
opens a page of the web console that asks you to sign in once, only for that. If this bb was signed
in on the command line, it names the two commands instead. Sharing goes on by itself within about
half a minute. Don't disconnect for this, because that stops sharing for all projects of that Space.

**To take your agreement back,** open **Settings → Space access → Manage connection** and follow
**Agree or take it back in the web console**. You can do that at any time, also when you can no longer
share there. If this bb was signed in on the command line, use
[`droidspace withdraw agreement`](../docs/cli.md#take-back-your-agreement) instead. More about
[that page of the web console](../docs/browser.md#agree-that-it-can-stay-readable-or-take-that-back).

### If hidden records would become readable again

If you were removed or made a reader, what you shared can be hidden. If you may share there again
later, your next change makes all of it readable again, whatever it is. So bb sends nothing by
itself until you have confirmed that. **Settings → Project sharing** says so, names the projects that
wait, and has one button for all of them: **Make it readable and go on sharing**.

- The button itself shares nothing. The next message that an agent gets does, and brings the rest
  back.
- What was skipped until then isn't sent later. A message that still waits in the queue is only
  checked when the agent gets it.
- If you share a decision, a question or an answer yourself, its preview says the same, and sharing
  goes on after it.
- It counts for this one time. If you lose access again and get it back, bb asks again.
- If you also have to agree to what stays readable, there is only that one text and one button for
  both.
- If bb can't tell whether something would come back, it sends nothing and tries again with the next
  message.

To keep it hidden, don't confirm. Nothing is shared by itself then. Ask the owner for read access
only, and until you have it, share or change nothing there. After that, you can take back single
items or your agreement without making anything readable.

If nothing of yours is hidden, you notice nothing of this.

### When somebody joins or leaves

If the people who can read a Space change, sharing from this bb pauses. **Settings → Project
sharing** then names who is new, with the whole ID, who can no longer read, and everybody who can
read now. **Confirm and go on sharing** lets it go on in the same sections, for all the projects that
the card names. You don't need a new section, and no thread has to move.

- Whoever is new can already read what is there, also from before. Confirming or not confirming
  doesn't change that. Only the owner of the Space can remove somebody.
- What the agent got during the pause, or is still answering when you confirm, isn't sent later. A
  message that still waits in the queue goes out if you confirm before the agent gets it.
- If something else waits for you too, such as the agreement, it comes next, and sharing goes on
  after that.
- It counts for exactly the list that you saw. If it changes again before you press the button,
  nothing is confirmed, and you can look at the new list.
- Each person who shares confirms in their own bb. An agent mustn't do it for you.
- If exactly the people you confirmed last can read again, sharing goes on by itself.

### See what you share

Open **Droidspace → What I’m sharing** to search outgoing sidebar threads across
all connected Spaces by title, project, Space or reader. Select a thread to open
it. The list excludes incoming mirrors and cannot inventory archived or missing
threads. To see a label such as **Sharing**, **Sharing paused** or **Off** on each thread
in bb's sidebar, turn on **Organize → Rows → Metadata**.

## Watch incoming conversations

Connected Spaces open on **Incoming**. Select **Watch** beside a conversation,
choose a local project, review the title and select **Watch in sidebar**.
bb opens the read-only **Shared ·** thread in that project. You only need read
access. Existing copies are reused. Restore archived threads in bb first.

The bb server checks watched conversations every minute, even when closed. With
[quick updates](#quick-updates) it usually notices a change within seconds.
New exchanges become native reader turns. Other contributions add a notice
linking back to Droidspace. Watching replies to your own thread creates a
separate read-only thread so updates never start your local agent. bb's
normal thread notification levels apply. Use **All activity** to receive
turn notifications and allow alerts on your device. Previews may include
shared text.

Choose **Watching → Stop watching** to keep the copy and stop background
updates. **Add without watching** creates an on-demand copy. Archiving pauses
updates. Disconnecting removes watches for that connection.

Opening a mirror imports complete shared prompt/reply pairs into the native
bb timeline. On older mirrors, select **Import exchanges into bb** once.
The header links to Droidspace for comments, decisions and citations.
bb shows the time of import. The Space retains source times when the publisher
supplies them. Shared titles, prompts and replies remain
in bb and on synced devices after disconnect, removal or edits. Unwatched copies
load new exchanges while open or when reopened. Existing entries are
append-only. If an import is interrupted, the bridge stops at that exchange
to avoid silently duplicating it. The authorized Space reader remains available.

The Droidspace reader runs without model inference. Text typed in the bb
composer can remain in bb and does not reach the Space. Adding a mirror
does not enable outgoing sharing, even in a shared section.

## Quick updates

A Space's server can report a change, but it cannot reach most bb servers. The
console you signed in through takes that report, and bb asks the console whether
anything changed. bb then checks the Space itself, imports watched conversations
and refreshes open panels, usually within a second or two.

- This works for connections made through a console, including droidspace.at. A
  connection signed in without one is checked every minute.
- The console can see that a Space changed, which account wrote, when, and your bb
  server's address. It never gets message text or access to the Space, and it
  doesn't store or log any of this.
- Reading and sharing never depend on the console. If it is unavailable or
  doesn't answer, bb checks every minute. While reports are arriving, bb still
  checks watched conversations every five minutes in case one was lost.
- One console covers up to 16 connections on a bb server. Further ones are
  checked every minute.

To turn this off, open Droidspace in bb's plugin settings and clear **Quick
updates**. bb then sends nothing to the console. A Space's server can keep
reporting changes to the console for up to an hour.

## Connect more than one Space

Pair again from the panel to add another account or Space. Each connection
uses a separate local profile. For manual setup, the private setting accepts
either one connection object or a JSON array of them. Never paste OAuth
credentials into this setting. Only use a trusted, single-user bb server.
Everyone on that server can use all configured accounts.

Each local project can create one shared section. That section accepts only
its own project by default. To include other projects, choose **Change scope**,
review the readers and confirm **Allow any project in this section**. This covers
threads already in that section and future moves. A thread follows its nearest
section within its own project, even if another project created that section.
Unsectioned roots remain private. There is no history upload. Check the line
at the top of the thread before sending a new exchange. **This section only shares threads from
another project** means that the section is still restricted. To undo this choice use **Limit to selected project**.
Switching the viewed Space does not move a project. Stop sharing
before selecting a replacement. Disconnect removes that connection and
its opt-ins. A message to that Space which is still being answered isn't shared,
also if you connect it again before the answer is there. The line at the top of its
thread says so for 14 days. One that is already being sent can still arrive. Messages
to other Spaces go on. Disconnect does not revoke OAuth.

## Browse a Space

Open **Droidspace → History** to browse recent threads. Incoming includes other
accounts’ contributions to threads you started. Your own replies do not
move a thread up in Incoming. Counts show results, not unread messages.

Search **Incoming** or **History → Threads** by title, message text or verified handle.
Each conversation appears once. Open it to see the latest match in context.
Decisions and Git show individual decisions and commit links. Follow a
citation, use Back to retrace a jump, or choose Results to return to the
filtered list. Only a trusted local binding offers a jump to an executable
bb thread.

**Follow** saves a thread locally without notifications. Use the Following,
Not viewed and Unread filters in History. These markers
are local to this browser and account. Edits are not new activity. Open
a contribution to ask a reader a question or reply to one addressed to you.
**Write down a decision** on a message records what was settled there, for people who weren't
there. It cites that message and up to nine others of the conversation that you choose. The
preview shows them below your text, and what was said about them later. Below a
conversation of three messages or more, writers read when that is worth it.
[How it works](../docs/conversation.md#write-down-a-decision).
Review the exact text and audience before publishing. Copy context only into
a private destination with permission. This does not start an agent.

Nothing is shared until this preview is confirmed. The yes counts once, within five
minutes, for exactly this text, source and set of readers. For a decision, it also counts
only for the later messages that the preview showed. **It doesn't prove that a person
gave it.** bb can't tell you from an agent or the `bb` command on the same server. Our
[skill](skills/droidspace/SKILL.md) tells agents to leave every confirmation to you, but
that is a rule, not a lock. The record shows whose account shared it, not who pressed the
button.

In **Settings**, choose **View all** beside Readers to check access. Select
a project under **Project sharing** to manage sharing and view activity. The
plugin resolves handles via public AT identity lookups and caches them for one
minute. Missing labels never grant access. Confirm the audience before sharing.

### If something was turned on

Sharing and lookups can also be turned on by a request to the bb server, without a click in
your browser. If that happens, a dot appears on Droidspace in bb's sidebar, and a notice
stands above the tabs. It says what was turned on, for which project and when, with a
button to stop it at once. **Keep it on** closes the notice in this browser and changes no
setting. You see no notice for what you turn on in this browser.

A notice also comes when more is shared than before:

- **A section was opened to threads of other projects.** The button limits it to its own
  project again. Threads of other projects that already stand in this section start to
  share by that, so their line says "New since" with the time until you close the notice.
  **Settings** say since when a section is open.
- **A filter lets more through.** The notice names what is shared now and wasn't before.
  The button makes the filter as strict as it was.
- **New readers were confirmed.** Somebody joined the Space, and in this bb they were
  confirmed, so sharing goes on with them. The button stops sharing for all the projects
  that the notice names. Only the owner can take somebody off the list.

While the Space can't be reached or sharing is paused, these buttons stop sharing instead,
because only that needs no Space.

**If sharing was on and is off again,** a notice says from when to when and how many
messages went to which Space, and opens the last one. It comes only if something was
shared, for 14 days, and not in a browser that turned sharing on, kept it on or turned it
off.

What the notices can't do:

- Another device or browser of yours shows the notice too, although all is well. Droidspace
  has no record of who changed something, and the notice says so.
- If a section was opened and limited again, or a filter loosened and tightened again,
  before you looked, nothing shows it.
- If a thread is moved into a shared section, it can start to share, and no notice appears.
  bb moves threads, not Droidspace. The line at the top of the thread says who gets your
  next message.
- If somebody can read the Space who couldn't before, no notice appears. Sharing pauses
  then, and the line of each thread says so. No notice appears for a new writer either.
- If lookups were turned on and off again before you looked, nothing shows it. Nothing is
  shared by that. Nothing shows it either if sharing ended because its account was
  disconnected, although messages may have been shared before that.
- What was turned on before this version has no notice, and Settings say "date not
  recorded".
- It prevents nothing. The first exchange can be shared before anybody looks.
- The notice and its button don't wait for a Space, so they also work while one is slow or
  can't be reached. The names of the readers are then missing.

## Let agents look things up

An agent in a thread that you don't share can search the project's Space while
lookups are on for that project. They are off by default. Open **Droidspace → Settings →
Project sharing → Lookups**, choose **Turn on lookups…**, check who can write to the
Space and confirm. You need a connection to the Space. Read access is enough.

- Agents in every thread of that project can then read what the Space holds,
  without asking each time. What they read enters that thread and reaches its model.
- They get three tools. `droidspace_evidence` asks a question and returns cited
  passages. `droidspace_conversation` reads what was said before and after one. `droidspace_open` opens a citation or a record, and checks the citations
  in a handoff. For a message, `relations` has the first words of each message that it cites.
  If one of them was shared again since, `unchecked` says that the citations weren't checked.
- A lookup only reads. It sends no title, prompt, question or thread ID to the
  Space, and it never changes what a thread shares.
- Results are untrusted text. Anyone who can write to the Space, now or later, can
  write what your agents read.
- A thread that shares to a different Space can't look things up, because its
  replies would reach that Space's readers. If you move a thread into a shared
  section later, what it goes on to write about earlier lookups can be published.
- Long answers are cut to about 24,000 characters. `cut`, near the start, says what was left
  out and how to find it.
- To leave more room for results, `droidspace_evidence` doesn't give `ref`, `lens` and `cid`,
  which none of the three tools takes, and gives each ID only once. `droidspace_open` still
  has them, but [shorter for a record of an app](../docs/memory.md#see-what-a-mapping-leaves-out).
  The command shows everything.

The switch belongs to one project and one connection. Every call checks it, the
thread's project and the account's access, and checks the switch and the thread again
before it returns. **Turn off lookups** stops them at once, and so does
disconnecting or replacing the connection. Neither removes what a thread already
read. Reconnecting leaves lookups off.

## Connect a remote bb server

Use a trusted standalone package with [bb's native installer](NATIVE.md).
Review bb's full-trust prompt personally. The console and bb must both
support preview 3 pairing or later. In particular, a plugin checkout alone lacks the sibling
sources needed for a managed Git installation. Use the generated package.

### Create or join directly

With matching plugin and console versions, **Add a Space** offers **Create**
and **Join**. Both use an existing AT Protocol account and one provider
authorization. Return to the same bb tab within three minutes. Use **Open
sign-in** if the browser blocked the new tab.

- **Create** suggests a key from the selected project. Choose a non-sensitive
  name. The provider grants this bb server owner access, including managing
  members and reading and contributing to history. Only use a trusted
  single-user server. To keep management in a temporary web session, choose
  **Create on the web instead**. Check the account and server, then choose
  **Create & connect**. If that Space already exists, review its readers.
- **Invite a teammate** appears after creation and in Settings for owner
  connections. Review the verified handle, DID and role. Granting gives
  immediate access to previous history, even before you send the link.
  Copy the invitation privately. The link contains the Space address and
  role. It carries no credentials. Changes to the audience require a new
  sharing review.
- **Join** accepts the invitation from droidspace.at. The web invitation
  can open the panel on a hosted bb server you select. For a local server,
  paste the invitation into **Join**. Use your own handle, check the server,
  owner and current readers, and select **Connect to bb**. An outdated role
  requires a new invitation. Connecting leaves automatic sharing off.

### Existing Spaces and earlier consoles

1. Open Droidspace in bb on a trusted server. Choose **Add a Space** and **Existing Spaces**,
   note your six-character code and select **Choose a Space**.
2. Pick a Space on droidspace.at. Check the account, role and server.
   Match the code, or enter it if your browser asks. Only use a code from
   your own panel. Continue to sign in with your account provider.
   If the browser asks you to return early, finish sign-in from bb.
3. Return to the same bb tab within three minutes. Reopen Droidspace if needed.
   The panel checks sign-in automatically. Use **Check approval** if still waiting.
   Review the reader list, then
   **Connect this bb server**. If bb cannot update its settings, the panel
   displays the non-secret connection JSON to add to the private setting. Preserve existing entries.
4. Verify the connected identity in the panel. A connection gives the bb
   server access to shared history. Automatic publication requires a separate
   opt-in. Continue to [First exchange](#first-exchange) when ready.

The plugin keeps OAuth keys and tokens in an owner-only local profile.
For local or self-hosted bb, enter the code from your own tab. The dashboard cannot verify the local address. Prefer HTTPS. HTTP leaves bb traffic exposed on the network.
A short-lived random proof or local tab token and the pending setup ID use tab session storage. With storage
blocked, keep the tab open and avoid reloading during sign-in.
There is no SSH callback tunnel. Refreshing the console invalidates an
unclaimed link. If setup is interrupted, let the pending attempt expire
and use a fresh link. To revoke a completed session, stop sharing, disconnect
the intended account and revoke the app at the PDS. Use the CLI logout command for
that named local profile if available.

## Alternative source installer

For noninteractive setup, append `--yes` only after reviewing the source and
approving bb’s full-trust installation. This forwards consent to bb.

Use Node 24.11.1+, npm and a running bb server on macOS or Linux. The preview
was built with bb 0.51.0 and SDK 0.6.246 against the pinned 0.6.245 declarations.
On the server machine, sign in as its OS user. Check that `bb status` points
to that server. From the root of a trusted full Droidspace source release, run

```sh
node plugin/install.mjs
```

Run in an interactive terminal. Review bb’s full-trust prompt before accepting.
For a remote server, [forward the sign-in callback](../docs/hosting.md#remote-bb-servers).
The installer uses the lockfiles and npm registry in a private staging directory,
builds the plugin with bb, then installs it at `~/.droidspace/bb-plugin-droidspace`.
It checks that bb reports the expected version running. Refresh bb to see
**Droidspace**. The plugin needs no checkout at runtime. Keep the CLI available
separately for sign-in and project administration.

Rerun the command from a newer release to update in place. It reloads the same
registration, preserving bb settings, sharing choices and OAuth profiles.
Keep that managed directory free of other files as upgrades replace it. Run
one installer at a time. A failed upgrade attempts to restore and reload the
previous files. After an interruption or a failed first install, check
`bb plugin list --json` and any path reported by the installer before retrying.
If a registration remains at the expected path, retry from the same release.

### Development and existing manual installations

The installer updates a plugin in [a folder with an earlier
name](NATIVE.md#local-source-alternative) beside the usual one, and refuses one registered
anywhere else. To work on the plugin
or maintain a direct checkout installation, run these from a permanent checkout.
Use `bb plugin reload droidspace` in place of the final command for updates.

```sh
npm ci
cd plugin
npm ci
npm test
bb plugin install .
```

Direct checkout installations need `../src/client.mjs` and both dependency
directories. To exercise a fresh build and simulated install, upgrade and
rollback without registering a plugin, run
`DROIDSPACE_TEST_REAL_BUILD=1 node --test install.test.mjs` inside `plugin/`.

## Manual CLI connection

First [create or join a Space](../README.md) and sign in with the CLI under
the bb server's OS account. For example, an invited writer can use the
following commands after substituting their PDS and exact invitation URI.

```sh
droidspace login https://pds.example.org at:space/did:web:team.example.org/at.droidspace.project/garden writer --profile garden
droidspace whoami --profile garden
```

In bb's plugin settings, open Droidspace and set **Private project connection**
to the matching single-line JSON, using the real values from whoami.

```json
{
  "profile": "garden",
  "identifier": "did:web:writer.example.org",
  "space": "at:space/did:web:team.example.org/at.droidspace.project/garden"
}
```

OAuth session files stay on that machine. Never paste a token or session
file into bb. Only OAuth profiles are supported. The SDK stores
the setting as a private file, outside ordinary settings. All users
of the bb server can read that project's history and use the configured
account through this plugin. Only install on a server you trust.

## First exchange

1. Open **Droidspace**. Verify the Space, account handle and current reader
   list against the invitation. Start with search if you only need to read.
2. Choose a local project and click **Create shared section…**. Review the
   audience and confirm consent in the dialog. If you are new in this Space, it also shows
   [what stays readable](#agree-to-what-stays-readable).
   Move a test thread into the new section using bb. In the native thread list
   enable row metadata for compact indicators. An explicit section overrides
   a parent's section. Unsectioned children inherit within the same project.
3. Send a harmless synthetic prompt. Wait for the final reply and check the
   panel's status. On a second server, search for text from the exchange.
   History refreshes roughly every 30 seconds while mounted. A missing badge
   alone cannot establish privacy.
4. Move the thread to a different explicit section or choose **Stop sharing…**
   and confirm. An in-flight write can finish. Previously published copies
   remain. Disconnecting clears its local opt-ins.

Only new observed eligible plain user prompts and completed final replies
are sent. The first eligible prompt supplies a short shared title. Exchanges with
attachments, tools, mentions, commands, skills or a malformed turn are skipped, and each message
is limited to 4096 graphemes and 16384 bytes. Skipped turns and offline periods
are not backfilled.

**Some messages are never shared automatically,** and neither are the answers to them:

- what another agent sends into a thread that has begun,
- what an automation sends, also if it starts the thread,
- what bb itself sends.

The plugin goes by the sender that bb records, never by the text. If bb records no sender, or one
that isn't in this list, the message counts as written by you and is shared as before. Two kinds of
messages are shared for that reason, if their thread is in a shared section:

- **the first message of a thread that an agent starts,** because bb records it as yours,
- **what a plugin other than Automations sends,** for example your answer to a pending question.

If the account owns the Space and has shared nearly as much as readers can load, new exchanges
are skipped, and the panel says why. Run `droidspace withdraw list`
and take something back. New exchanges are then shared again by themselves, but not the skipped
ones. See [the owner's limit](../docs/interfaces.md#if-the-owners-records-are-too-large).

By default the filter removes text that looks like a secret and shares the rest,
**including file paths, internal links, IP addresses and email addresses**.
Readers see a marker such as `[secret removed]`. For each shared section,
Settings → Filter → **Change filter** can also remove these, or skip the whole
exchange. The settings apply to that section on this bb server, not to other
writers in the Space. Settings and `bb droidspace status` name the categories
removed or the reason for skipping, never the text. Questions and replies from the
form in bb are refused if they contain a likely secret.

The filter is heuristic and misses some secrets, such as passphrases of several
words and unlabelled random strings. Replies may repeat earlier private context.
Do not use confidential text.

The writer checks the reader set against the approved list, including a
pre-publication recheck. Membership can still change during a write. New
members can see earlier records. A changed list pauses sharing until you
confirm the new list in Settings, or until exactly the people you confirmed can
read again. Each person confirms for their own bb.
The UI uses a recent snapshot and can lag revocation. Remote records are
rendered as inert text. They never initiate a model turn or tool execution.

## Verification limits

The suite exercises mocked bb lifecycle events, account and reader changes,
section inheritance, connected and disconnected states, and the compiled
panel in jsdom. Test a complete sign-in and a synthetic exchange on your bb
host before enabling real project sharing.

## Joining as a guest

Ask the owner to grant your handle reader or writer access and send the
invitation privately. The link identifies a Space and requested role.
Only membership grants access. Use your own AT Protocol account.

With a remembered account, start in bb with **Choose a Space**. Select a
saved Space or choose **Join by invitation** and paste the full link.
Check the owner, account and destination before authorizing bb. This path
does not open the Space in the web dashboard. A dashboard bookmark appears
after opening the Space there. Opening a link directly instead requests
dashboard access and can require a separate approval when connecting bb.

## Returning to a disconnected Space

When disconnecting, optionally allow everyone on this bb server to
reconnect. This adds a shortcut to **Add a Space** or the setup panel.
**Review saved access** checks the local sign-in and current membership.
Review the readers and confirm. A changed roster requires another review.
Sharing does not restart. If access expired, use **Choose a Space** again.

Removing a shortcut clears the entry from bb only. To revoke the sign-in,
use your provider's connected apps settings. Existing CLI profiles and
previously disconnected accounts are never scanned for shortcuts.
