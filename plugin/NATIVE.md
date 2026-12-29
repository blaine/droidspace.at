# Droidspace for bb

Browse project history, follow citations and share eligible conversations from
an explicitly enabled project section. Each participant needs a Spaces-capable
account. This preview supports trusted, single-user bb servers.

## Check what you’re sharing

The line at the top of a thread says whether your next message is shared, and
with whom. If sharing is paused or bb can't tell, it gives the reason. Open the
line for the readers and more. **Published** means that an earlier copy exists, not that
every message is in it. If bb knows that a recent message of yours wasn't shared, the
line says so. Open it for the reason.

Open **Droidspace → What I’m sharing** to search outgoing sidebar threads across
all connected Spaces by title, project, Space or reader. Select a thread to open
it. The list excludes incoming mirrors and cannot inventory archived or missing
threads. Enable **Organize → Rows → Metadata** for labels in the native sidebar.

## Watch incoming conversations

Connected Spaces open on **Incoming**. Select **Watch** beside a conversation,
choose a local project, review the title and select **Watch in sidebar**.
bb opens the read-only **Shared ·** thread in that project. You only need read
access. Existing copies are reused. Restore archived threads in bb first.

The bb server checks watched conversations every minute, even when closed. With
**Quick updates**, on by default, the console you signed in through tells bb that
a Space changed, usually within seconds. The console can see which Spaces are
active and who writes, never the text. Turn this off in bb's plugin settings.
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

## Install a managed release

Use bb 0.51.0 or compatible. Obtain the reviewed standalone repository's
HTTPS URL, full 40-character commit ID and SHA-256 of `SHA256SUMS` from a
trusted maintainer. This preview has no marketplace listing. The example
host is a placeholder. Do not install the parent project or a floating ref.

In a clean local checkout at that commit compare `git rev-parse HEAD` and
`shasum -a 256 SHA256SUMS` with the trusted values, then run
`shasum -a 256 -c SHA256SUMS`. Review the file list for extras. Checksums
alone cannot establish trust. In an interactive terminal connected to the
intended bb server, run the following from that checkout after replacing
the URL. The server needs Git and npm access. No SSH access is required.

```sh
bb status
commit=$(git rev-parse --verify HEAD) &&
  bb plugin install "git:https://example.org/team/bb-plugin-droidspace.git@$commit"
bb plugin source droidspace
```

Review the resolved source and full-trust prompt personally. Plugins can
read all bb data and other plugin secrets. Verify the installed commit.
A commit pin does not track updates. Keep only one installation. Back up
state before removal, which deletes settings and secrets.

## Local source alternative

From a reviewed full Droidspace release on the bb server as its owner,
run `node plugin/install.mjs` with Node 24.11.1+ and npm. This stages a
locked build under a private `~/.droidspace` and installs a local path.
Rerun from a reviewed newer release to upgrade that path. Keep using the
same installation method.

The installer also updates a plugin that bb runs from another folder directly
under `~/.droidspace`, if its name starts with `bb-plugin-droidspace-`, such as
`bb-plugin-droidspace-preview3`. The folder keeps its name, and bb keeps the
settings and connections. If the installer didn't make the files that were there, it
moves them to `~/.droidspace/.previous-droidspace-…` and prints where. Delete that
copy once the new version works. For a plugin anywhere else it stops and changes nothing.

Both paths expose the **droidspace** skill. Check for its name in
`bb skill list --json` and in a fresh thread’s slash-command skills list. It gives panel instructions. It does
not sync messages into model context or authorize a reply or execution.

## Connect and verify

Refresh bb and open **Droidspace**. With a matching console, choose
**Create** or **Join** in **Add a Space**. Enter your AT Protocol handle
and authorize the selected Space once at your account provider. Return to
the same tab to check the server, account and audience before confirming.
Creating grants this bb server owner access, including managing members.
Choose creation on the web if you want to keep that authority in the console.
Inviting someone gives access to previous history immediately on confirmation.
Send invitation links privately. No link alone grants access.

For existing Spaces or an older console, select **Add a Space** to connect the
authorized account for your project. In the dialog, select **Choose a Space**. Note the code before opening your browser. Confirm the Space,
account, access and bb hostname, then continue to sign in. Only enter a
code from your own bb panel. For local servers, enter the code on droidspace.at. Use a trusted network and prefer HTTPS. For blocked popups, copy the private setup link only into the plugin panel. Verify the origin, Space and account before
signing in. Return to bb, check approval and review the reader list before
choosing **Connect this bb server**. No CLI or SSH tunnel is needed.

Run `bb droidspace status` to see which source is installed. `build` gives
the version and, when known, the source commit.

The alternative manual method uses the separate
Droidspace CLI running under the same OS account as bb. Use the single-line
connection JSON from `droidspace whoami --profile NAME` in the private plugin
setting. Never paste an OAuth session file or password.

Check the Space, account and reader list. Sharing starts only after a shared
section is created and confirmed. That doesn't prove that a person did it, because bb
can't tell you from an agent or the `bb` command on the same server. Children without
a section can inherit sharing within the project. All readers can see
published history. Filtering can miss secrets. Stopping or moving out
leaves published copies. Use synthetic data for any approved test.

## Maintainer verification

From the full project root with Node 24.11.1+, npm and bb on PATH, supply
a new directory outside the checkout.

```sh
npm --prefix plugin run verify -- /absolute/new-directory
```

The command builds in temporary storage with locked production dependencies,
checks bb artifact identities and the skill layout, then supplies the pinned
SDK for a synthetic setup test. It regenerates the tree and compares sorted
per-file SHA-256 checksums. Record the printed digest of `SHA256SUMS` with
the exact standalone commit when distributing. Only source files are
checksummed. No plugin registration, server, tag or publication is involved.

Maintain the explicit lists in `plugin/package-native.mjs` for both installers.
Add new frontend imports to `app` for path rebuilds, backend files to
`sources.plugin` and shared modules to `sources.src`. Review any new runtime
dependencies separately. The standalone lock aliases the plugin's Zod 4
to coexist with the protocol libraries' Zod 3.
