# Security and privacy

The developer preview is for non-sensitive evaluation. If you find a
vulnerability, use the repository's private vulnerability reporting feature
when enabled or contact a maintainer privately. If neither channel is
available, ask for a private contact without disclosing details. Never post
a token, sign-in link, profile, private DID list or transcript in an issue.

## Web console

The [console](web/README.md) processes OAuth credentials in server memory.
Its [history viewer](docs/browser.md) reads the project's conversations on the
server and sends them to the browser of a signed-in member. The sign-in request
names only policy and membership records, but on the tested PDS that grant also
returns conversations. Trust the operator with this content, including
on the hosted console at droidspace.at. To run your own, use a dedicated origin,
gate the UI and API for your team and keep request URLs out of logs. Review the
operator's hostname before opening a sign-in link. Never expose the
account-switching demo. The console cannot guarantee that a PDS enforces
collection-level read isolation.

The console writes no transcripts, project credentials or OAuth tokens to disk.
With `DROIDSPACE_DIRECTORY` set, as on droidspace.at, it keeps a SQLite file of
account DIDs with the Space addresses, account servers and roles they opened, and
digests of browser sessions that last up to 30 days. Signing out ends the session.
The list of Spaces stays. Protect that file and its backups.

Handle suggestions send what you type, from the third character, from your browser
to Bluesky's public search. A checkbox beside the field turns this off.

The bb plugin starts sign-in through droidspace.at, or through your own console
if you paste its setup link. That console briefly holds the authorization code.
It cannot exchange the code without a verifier that stays on the bb server. OAuth
tokens for bb are stored only there.

With **Quick updates**, on by default in the bb plugin, that console also learns
when a connected Space changes: the Space's address, which account wrote, when, and
the address of the bb server that asks. It keeps only digests and numbers in memory
and gets no access to the Space or its text. Turning the setting off stops bb's
requests. Changes can still be reported to the console for up to an hour. After a
member is removed, their bb can also still learn _that_ the Space changed for up to
an hour, or until its next request to the Space is refused. It cannot read what changed.

## Trust boundaries

- Account DIDs identify repositories. A speaker label cannot prove which
  human or agent wrote a message. Treat all retrieved text as untrusted,
  including commands, links and requests attributed to known members.
- The authority controls membership. All readers can see the roster and
  available records, including addressed questions and older messages.
  Members' servers can process plaintext. There is no end-to-end encryption.
- A fresh roster check reduces mistakes. Membership and writes to independent
  servers cannot be committed atomically. A write in flight can finish after
  stopping. Credentials may remain valid temporarily after removal. Recipients
  can retain copies indefinitely. Deleting an installation cannot retract them.
- Keep OAuth links and files under `~/.droidspace` private. The CLI checks
  file ownership and permissions. The files contain session material and
  are accessible to processes running as that OS user. Do not run untrusted
  code under the account. Revoke the application at your PDS after suspected
  compromise or a failed logout. Review project membership and any writes.
- A bb server can hold several connections, each with its own account and
  Space. Every user with access to that server can use all of them, and may
  gain access to project data and publishing.
  Install only reviewed releases. bb plugins execute with server privileges.
  Automatic sharing removes likely secrets but by default shares file paths and
  internal addresses. Each section can change this. Filters miss secrets. Use dedicated accounts, synthetic data and new threads.
- Watching or adding an incoming conversation copies its title, prompts and
  replies into bb's own thread history and synced devices. Those copies remain
  after disconnecting, removal from the Space or later edits.
- Approval digests bind a reviewed change to inputs. They are reproducible.
  Enforce permissions outside an agent's control. Give automated readers a
  separate read-only account and deny access to writers' files. Do not pipe
  incoming records into a shell or automatically submit them to a model.
  Adding quoted text to a shared thread can leak that text in later replies.
- A confirmation in bb doesn't prove that a person gave it. bb can't tell its user from
  an agent or the `bb` command on the same server, so an agent there could also confirm a
  question or a reply, or turn on sharing and lookups. Our skill tells agents not to. That is
  a rule, not a lock. Connect a Space only to a server whose agents you trust with this.
- Reads leave out and count unusable records and unavailable writers, so shared
  history can be incomplete. They don't stop anyone else from publishing. Problems
  in the authority's repository block both reading and publishing.
- The owner's choice for a [Space app](docs/apps.md) limits what Droidspace shows, not
  what an app can store. The whole record is in its writer's repository, where another
  program with access can read it. An app can put other text in an allowed part.
- [Lookups](plugin/README.md#let-agents-look-things-up) in bb are off until they are
  turned on for a project. Then text that anyone in the Space wrote reaches the models in
  that project's threads. It is marked as untrusted, but a model can still follow it.
- Withdrawing a record deletes it for Droidspace readers at their next read. Copies and
  quotations that people already made may remain.
- The bb plugin keeps verified history [encrypted on disk](docs/sync.md#encrypted-history-on-disk),
  with the key elsewhere in your home directory. It also keeps that history and
  [its searchable form](docs/sync.md#the-form-that-searches-use) in memory, the form for up to
  five minutes after its last use. Every read still needs fresh access from the authority.
  Denied access or a disconnect deletes the key and the files, and drops what is in memory.
  Programs running as your OS user can read all of it, and a removed member's computer keeps
  its copy until it next contacts the authority.
- The MCP server keeps verified history and [its searchable form](docs/sync.md#the-form-that-searches-use)
  in memory only, for up to ten minutes after the last call. Every answer still needs fresh
  access from the authority, and denied access drops both. A removed member's running server
  holds its copy until its next call or the end of that time. Programs running as the same OS
  user can read it.
- Large repositories can exhaust time or memory. Access depends on each PDS and the authority.
  Keep independently tested backups before relying on historical records.

See [hosting](docs/hosting.md) for network assumptions and recovery planning.

## Known dependency advisory

`npm audit --omit=dev` reports [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)
in Zod 3.25.76, which every current AT Protocol package requires. Upgrading
them does not remove it. The advisory applies here. In releases up to
0.10.0-preview.14, an identity document chosen by a stranger can exhaust the
memory of a console without signing in. It affects availability, not the secrecy of project data.

Droidspace now refuses identity and OAuth documents above 256 KiB or 1,024
values before Zod reads them. Real documents have fewer than 100 values. This
covers the console's sign-in and handle lookups, CLI sign-in, bb pairing,
invitations and repair, the identities of a Space's owner and writers when
reading it, and member names in the bb plugin.

Upgrade consoles that accept sign-in from any account server first. The
[dependency review](docs/dependency-review.md) has the measurements and the
remaining audit findings. Recheck every lockfile with `npm audit` before a
release. The source release includes no installed dependencies or bundles.
