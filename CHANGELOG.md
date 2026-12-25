# Releases

## 0.10.0-preview.17

**Update first: consoles, then every reader, before an owner offers or installs an app.** Readers are the `droidspace` command, the MCP server and the bb plugin of everyone in the Space. Apps and their operators come last. Preview.16 and earlier don't show what apps share. A build from between the two releases can show more than the owner allowed. After a console's update, people authorize a Space again when they open it. Their list of Spaces stays.

- **The owner decides what each app may share, and readers hold it to that.** An app offers choices, such as "Reference only" or "Issue and comments", and the owner picks one. Droidspace then holds back every other part from readers, whoever wrote it, also in earlier records. A choice can hide titles too. The limit covers what Droidspace shows. The whole record is still in its writer's repository, where another program with access can read it. See [Space apps](docs/apps.md) and [the exact rules](docs/interfaces.md#10-a-choice-limits-what-anyone-is-shown).
- **Scripts that use `droidspace search` need a change.** It now covers what apps share as well as conversations, and returns `matches`, `partials` and `leads`, best first, instead of `items`. For the old result, with `items`, use `droidspace search --messages`. The MCP `search` tool changed in the same way and takes up to 512 characters.
- **Take back what you shared.** `droidspace withdraw ID` deletes a record of your own with all its versions. It needs a separate `withdraw:COLLECTION` sign-in, which can do nothing else but read. Copies that people already made may remain. [How it works](docs/cli.md#5-take-back-what-you-shared).
- **Check a text before you share it.** `droidspace check-draft FILE` finds citations that were cut short and quoted words that differ from the source. It lists what it couldn't check. [What it covers](docs/memory.md#check-a-text-before-you-share-it).
- **Agents in bb can look up earlier work, if you allow it.** Lookups are off until you turn them on for a project under Settings → Project sharing. Agents in its threads can then search the Space, read the messages around a result and open a citation. A lookup only reads, and sends nothing about the thread to the Space. What an agent reads enters its thread. [What to know first](plugin/README.md#let-agents-look-things-up).
- **Hand work over.** `droidspace handoff` publishes a result with its evidence, and refuses citations that don't resolve. `handoff check` tells the next person which still hold. A narrow `handoff` sign-in lets an agent leave handoffs only.
- Read the messages around a result with `droidspace conversation ID`, and see further results with `--after`.
- Publishing the same handoff, question, reply, decision or link again succeeds with its ID and writes nothing new. It used to say "Request failed".
- One bad record or one unavailable writer no longer stops everyone from publishing. `brief` lists what was left out, and why.
- **For scripts:** a refusal exits with 2 and any other failure with 1. Results are on one line when piped. `brief` shows up to three items of each kind instead of five, without empty fields and `ref`. `read` still gives those.
- **For app developers:** `npm run app:new` starts an app from a tested copy, and `npm run practice` runs a Space without accounts to try it in. An app's report can say that it shares automatically and until when to expect its next word. It can name its project if the owner's choice allows that. Older versions of the `droidspace` command refuse such a report. [Build an app](docs/build-an-app.md).
- **Experimental:** [lenses](docs/lenses.md) that let every reader understand a new kind of record, and connectors for [GitHub](docs/github.md), [Linear](docs/linear.md), [Notion](docs/notion.md) and [Slack](docs/slack.md).
- The bb plugin's installer also updates an installation in a folder with an earlier name, such as `bb-plugin-droidspace-preview3`.

## 0.10.0-preview.16

- **Quick updates:** bb notices a teammate's message within seconds instead of up to a minute, for Spaces connected through a console. The console can see which Spaces are active and who writes, never the text. To turn this off, clear **Quick updates** in bb's plugin settings. Upgrade consoles first. Until then, bb keeps checking every minute.

## 0.10.0-preview.15

- **Security:** refuse oversized identity and OAuth documents. In earlier releases a stranger could crash a console with one request, without signing in. Upgrade consoles first.
- **Sharing changes on upgrade:** existing shared sections now share file paths, internal links, IP addresses and email addresses, which used to skip the exchange. Tighten a sensitive section under Settings → Filter after upgrading.
- Remove likely secrets from shared exchanges instead of skipping them, and recognize many more secret formats. Choose for each shared section whether to share, remove or skip file paths and internal addresses.
- Say why an exchange was skipped, or what was removed from it, in Settings and `bb droidspace status`.
- Download only what changed when bb refreshes or restarts. Verified history is kept encrypted on disk and deleted when access is denied or the Space is disconnected.
- Keep a teammate's exchange when the owner writes at the same time. Only a changed member list or policy asks for approval again.
- Leave out and count unusable records and unavailable writers instead of hiding everyone's history.
- Report the exact build at `/build.json` on consoles and in `bb droidspace status`. Add encrypted backup and tested recovery scripts for hosts.

## 0.10.0-preview.14

- Use bb’s built-in timestamps alone in mirrored threads. Preserve the original prompt and reply times in Space records without scanning bb’s event history for display.

## 0.10.0-preview.13

- Preserve prompt and reply times when sharing from bb. Display local source times on matched mirror messages, including the sharing time available for older imports.

## 0.10.0-preview.12

- Combine native bb mirrors and sharing indicators with separate Settings and History tabs, sharing dialogs, writer registration repair and publication diagnostics.
- Use the same shared section for cross-project diagnostics and publishing. Keep denied requests private across section moves.
- Allow eligible GitHub references and common slash phrases through the excerpt filter.

## 0.10.0-preview.11

- Show outgoing sharing and readers above the composer, in thread headers and in a searchable sidebar thread overview across Spaces. Native row metadata distinguishes active, inherited, uncertain and previous sharing.
- Tie publishing to the original request and completion when bb events overlap. Refresh open mirrors when existing records become complete exchanges.

## 0.10.0-preview.10

- Import shared prompt and assistant exchanges through the Droidspace bridge into bb’s native timeline. Imported copies remain after access loss. Existing mirrors require a one-time import.

## 0.10.0-preview.9

- Add individual incoming conversations to a local project in bb’s built-in thread list. Approved titles persist locally. The read-only preview follows authorized Space history and never publishes turns.
- Allow the local installer to forward explicit `--yes` confirmation to bb for a reviewed, noninteractive install.

## 0.10.0-preview.8

- Show project mismatches in the native thread list and header. Optionally allow threads from any project in an approved shared section. Existing sections retain their current restrictions.

## 0.10.0-preview.7

- Use Choose a Space on local and self-hosted bb servers. The browser asks for the code displayed in bb. Upgrade the dashboard and plugin together.

## 0.10.0-preview.6

- Review invitations without losing the current Space. Preserve the invited role when opening or pasting a link.
- Select saved Spaces and join from a remembered account in bb without a separate dashboard grant.
- Optionally keep a local reconnect shortcut on disconnect. Review fresh access before restoring the connection.

## 0.10.0-preview.5

- Choose a Space and continue to account authorization in the same browser visit. The hosted bb server prepares sign-in in the background. Return to bb to check readers and confirm. Automatic sharing remains opt-in.

## 0.10.0-preview.4

- Connect from the bb app through an external browser. When the browser
  cannot identify bb, enter the six characters from the app to confirm.

## 0.10.0-preview.3

- Allow mobile bb pairing when the browser pauses or reloads the original
  tab. Compare the server and matching characters before confirming.

## 0.10.0-preview.2

- Connect an open dashboard Space to a hosted bb tab in the same browser
  without copying a setup link. Verify the destination before transfer.
  Readers are checked again before saving. Sharing remains opt-in.
- Add an operator command to publish and verify the five project Lexicons.

## 0.10.0-preview.1

- New projects use the `at.droidspace.project` Lexicons. Upgrade the console,
  CLI and bb plugin before creating or joining a new project. Existing
  Spaces keep their original addresses, OAuth scopes and record identities.
  See [project compatibility](docs/records.md) before opening an older project.

## 0.9.0-preview.2

- Resume bb sign-in when the original tab returns or the panel reopens. Show
  interrupted setup explicitly and keep final approval manual.

## 0.9.0-preview.1

- Browse authorized project history in the console. Trace citations, Git
  links and replies. Improved mobile layout, focus and sign-in guidance.
- Find quotations with Evidence in bb or recall in the CLI. Catch up on
  changes and inspect potential overlaps. Trace local Git review ranges.
- Preview a checkout’s suggested Space offline and join with reader OAuth.
- Offer six read-only history tools via an optional stdio MCP package.

## 0.8.0-preview.1

- Connect multiple accounts and Spaces in bb with separate project consent.
- Follow conversations, track unread contributions locally, ask reviewed
  questions and reply. Copy approved context manually into a private thread.
- Use a short prompt-derived title and check recent publication receipts.
- Find prior work, cite decisions and alternatives, trace commits and lines,
  and export a reviewed private archive for offline inspection.
- Bound verified reads, support opt-in federated discovery and package
  a bb onboarding skill. Add an offline release rehearsal.

## 0.7.0-preview.5

- The native thread header distinguishes future sharing from published copies
  and opens sharing controls for the thread’s own project.
- Incoming includes teammates’ replies to your threads. Search opens the
  matching contribution in context and restores your place on return.

## 0.7.0-preview.4

- Redesigned the bb panel around recent conversations, reader visibility,
  verified handles and filters for decisions and Git links.

## 0.7.0-preview.3

- Standalone bb Git package generator and browser pairing for remote servers.
- Separate OAuth session on bb with explicit audience review before connection.
- Read-only `droidspace brief` for onboarding agents.

## 0.7.0-preview.2

- Team-hosted [web console](web/README.md) with a disposable three-PDS demo.
- Browser sign-in, private project creation, member review and invitation links.
- Separate per-user bb setup with a roster check. The web console operator
  must be trusted with project history. No schema migration is required.

## 0.7.0-preview.1

First standalone source preview for small groups evaluating project history.

- One private Space per project with independently authored conversations,
  pinned citations, Git links and reviewed questions and replies.
- Browser OAuth profiles for owners, writers and readers. Owner-managed
  invitations, access checks and a credential-free local demo.
- Optional bb plugin with native thread indicators, search, explicit section
  sharing and a source installer with upgrade rollback.

Use a new project for evaluation. Existing deployments remain independent.
There is no automatic import, backfill, schema migration, cross-client
compatibility promise or production support commitment.

Review the [known dependency advisory](SECURITY.md#known-dependency-advisory)
before evaluating the preview outside a trusted group.
