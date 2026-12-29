# Share a lens with a project

A tool author can ship one [JSON lens](lenses.md) alongside their Lexicon.
A project writer offers that file in the Space. The owner reviews the
mapping and selects a specific release. From the next read, everyone using
a catalog-aware CLI, web console or MCP server can browse, search and cite
existing records of that type. No per-reader configuration or rebuild is
needed. An older reader continues to ignore unfamiliar collections.

## Try it without credentials

From the checkout root with Node 24.12, npm 11 and Git, run

```sh
npm ci
npm run demo:catalog -- --html ferry.html
```

Open the new file. Compare **No lenses**, **All four enabled** and
**GitHub disabled**. Search for `ferry` across a Discourse forum, GitHub,
a Colibri text channel and a Tangled issue. Try `index` to find the GitHub
Discussion. Copy a GitHub citation, disable GitHub in the walkthrough and
try opening the citation again.

The HTML switches between synthetic snapshots captured on three disposable
Personal Data Servers. The demo verifies the same reader code throughout,
including a new read after enabling and selective removal after disabling.
It needs no hosted account. Leave the HTML outside a release checkout.

## Choose a publisher

An app that writes its own records to the project only needs to distribute
the mapping. If the source lives elsewhere, an authorized publisher must
bring selected records into the project. A reader never runs a publisher's
code, follows a URL from a lens or logs into another service.

To read a live issue, pull request conversation or Discussion with the
GitHub CLI, use the [GitHub importer](github.md) and its own lens.

These [example publishers](../examples/community/README.md) convert small
JSON captures offline. They exercise the documented shapes with synthetic
fixtures. They provide no background synchronization or live credentials.
Use your own collection namespace before distributing a new integration.

| Converter   | Input                                                                               | Supported subset                                                     |
| ----------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `discourse` | [Topic response and forum origin](../examples/community/README.md#discourse)        | One complete, regular topic with raw post text                       |
| `github`    | [GitHub GraphQL response](../examples/community/README.md#github)                   | One issue with comments or Discussion with a single level of replies |
| `tangled`   | [Ticket view and comments](../examples/community/protocols.md#tangled)              | One Markdown issue and one complete comments page                    |
| `chat`      | [Publisher-selected Colibri excerpt](../examples/community/protocols.md#group-chat) | Text from one channel with native message URIs                       |

For a local preview, use a sample or substitute an authorized capture on
stdin for `--sample`. Use `github --discussion` for the Discussion sample.
The converter accepts at most 2 MiB of input and emits one record of at
most 64 KiB. Use a private directory for any actual source files.

```sh
node examples/community/convert.mjs discourse --sample > topic.json
DROIDSPACE_LENSES="$PWD/examples/community/discourse.json" bin/droidspace lenses preview < topic.json
```

Review the whole record before sharing. Any reader can access and retain
fields omitted from the projection. Bringing a chat excerpt into a project
makes a separate copy. Source moderation, edits, permissions and deletions
do not carry over. Source actors are claims from the record publisher.

## Offer a release

Use an existing `at.droidspace.project` Space and [CLI](cli.md). Set
`SPACE` to its full URI and `PDS` to your own HTTPS account server origin.
Choose fresh profile names. The examples use the same Space for all roles,
with each participant signing into their own PDS. The publisher needs
write access. They can be the owner or an existing writer who reviewed
the author's file. There is no need to add the author to a private project.

```sh
bin/droidspace --profile offers login "$PDS" "$SPACE" publisher
bin/droidspace --profile offers catalog publish < examples/community/discourse.json
```

The first write command always returns a preview. Review the full mapping,
what it leaves out, audience, account and destination. Set `APPROVAL` to
that preview's `approval` only if you agree, then repeat the command.

```sh
bin/droidspace --profile offers catalog publish --approve "$APPROVAL" < examples/community/discourse.json
```

The authenticated Space writer is the **mapping publisher**. This does
not establish control of an external namespace. Verify the author's digest
independently with `bin/droidspace lenses` and a locally reviewed file.
A release contains one lens. For changes, increment its version and publish
again. Existing selections remain pinned.

## Review and enable

On the owner's machine, sign in with a separate curator profile. Run the
list command to find `publisher` and `digest`. Set `PUBLISHER` and `DIGEST`
from the release you want to inspect. The preview shows the complete
mapping, previous selection, publisher, revision, audience and destination.
Check the paths and losses, particularly fields that a new version exposes.

```sh
bin/droidspace --profile curator login "$PDS" "$SPACE" curator
bin/droidspace --profile curator catalog list
bin/droidspace --profile curator catalog enable "$PUBLISHER" "$DIGEST"
```

After review, repeat with the new approval.

```sh
bin/droidspace --profile curator catalog enable "$PUBLISHER" "$DIGEST" --approve "$APPROVAL"
```

This is also how to upgrade or intentionally return to a previous release.
Only one selection per collection is active. A project can enable up to
32 at once. No upgrade is automatic. An explicitly configured local lens
takes precedence for that collection. **Lenses** in the web explorer
distinguishes local, enabled, overridden, unavailable and disabled mappings.
Use **Reload memory** to refresh an open view.

Any authorized CLI reader can use `catalog list` and
`catalog export "$PUBLISHER" "$DIGEST"`. Export writes the standalone
JSON mapping to stdout. Review before redistributing. It carries no authority
to enable itself in a different project.

## Import a reviewed example

For the Discourse example, the writer logs in separately with a grant
scoped to the exact collection. This helper accepts a plain JSON record,
including the matching `$type`. It rejects byte and link encodings,
ambiguous JSON keys, non-integer numbers and unsupported mappings.
The preview displays **both the record and the projected fields**.

```sh
bin/droidspace --profile forum login "$PDS" "$SPACE" source:example.discourse.topic
bin/droidspace --profile forum catalog capture < topic.json
```

Set `APPROVAL` from this preview after checking the full input.

```sh
bin/droidspace --profile forum catalog capture --approve "$APPROVAL" < topic.json
bin/droidspace --profile reader evidence ferry
```

Here `reader` is an ordinary existing reader profile. See
[project memory](lenses.md#browse-search-and-cite) for exact quotes.
An identical capture in the same writer's repository reuses its record
key. Changed inputs produce separate records. This example preserves
observations and makes no attempt to reconcile an upstream edit or removal.

## Disable and recover

```sh
bin/droidspace --profile curator catalog disable example.discourse.topic
```

Review and repeat with `--approve "$APPROVAL"`. Disable consults the
authority alone. An offline publisher cannot block it. Disabling a lens
leaves records, existing copies and local overrides in place. Once the
same mapping and source revision are visible again, their old citations
work again. After an upgrade, `quote` also [tries mappings that the
owner enabled before](lenses.md#cite-across-mapping-versions). A different source revision
requires fresh citations.

The CLI checks approvals against current state. If the approval is stale,
start a new preview. After a network interruption inspect `catalog list`
and the relevant record before retrying. Writes are never retried
automatically. A cross-repository check cannot be atomic with a remote
publication. A concurrent change can still make a new selection unavailable.

## Interoperability notes

These collections are experimental, scoped to one Space and unregistered.
The [reader](../src/catalog.mjs) and [integration test](../test/catalog.test.mjs)
define the format. They do not change the five native project Lexicons.

- `at.droidspace.lens.release` has a key equal to the lens digest and
  fields `$type`, `space` and `document` (the standalone JSON as text).
  Reusing the document in another project requires a new Space record.
- `at.droidspace.lens.installation` is honored only in the authority's
  verified repository. The owner writes a sequential event and a current
  checkpoint with the same value in one batch. Both include the Space,
  collection, enabled state, sequence, previous event CID, mapping publisher,
  release CID, version and digest. The checkpoint key is lowercase hex
  SHA-256 over the UTF-8 JSON string of the lowercased collection. Event
  keys append a hyphen and the decimal sequence starting at one.
- Conflicting reviews cannot create the same next event. A missing event,
  broken link or inconsistent checkpoint blocks that collection. A missing
  or changed release is unavailable. Readers cannot detect a complete
  rollback of the authority's repository to an internally consistent state.
  That holds for everything in it, also for who can read, and for what stays readable
  after a removal. If its server was restored, follow [the steps after a
  restore](recovery.md#after-a-server-is-restored-from-a-backup).
- The publisher and capture grants allow read and create for one write
  collection. The curator needs read, create and update for the installation
  collection to advance the checkpoint. No role here requests deletion or
  membership management. Existing bb, browser and reader grants are unchanged.
  Only the CLI performs catalog writes. The dashboard and MCP remain readers.
