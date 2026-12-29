# Bring GitHub conversations into a Space

A teammate can save an issue, a pull request conversation or a Discussion
alongside project history. Another reader can find a comment with
`droidspace evidence`, cite it and follow the source URL back to GitHub.
Only the importer needs GitHub access. Readers of the Space can retain
the entire copy even if the original is private or later disappears.

## Try a read on your machine

Run `npm ci` in a trusted checkout, then use the
[GitHub CLI](https://cli.github.com/manual/gh_api) signed in to github.com
with read access to the repository and the relevant conversation types.
The first two commands below work without a Droidspace account. Substitute
your repository, then use one of the returned URLs.

```sh
bin/droidspace github list OWNER/REPO
bin/droidspace github inspect "$URL"
```

List returns up to ten recently updated results per category and the
totals. Inspect reads the whole selected conversation and prints the
record and the bundled lens projection locally. Neither command writes
to a Space. Use the main link ending in `/issues/NUMBER`, `/pull/NUMBER`
or `/discussions/NUMBER`. A comment fragment, query string or alternate
host is rejected to avoid importing more than the link suggests.

## Set up the project once

Use an existing [project Space](cli.md) and [catalog](catalog.md).
Set `SPACE` to its full URI. Each participant uses their own HTTPS PDS
origin for `PDS`. Keep each profile on its user's machine. The same
person can perform all three roles with distinct profiles.

A writer offers the [bundled mapping](../lenses/github.json). Review the
JSON and audience, then use the returned approval for that operation.

```sh
bin/droidspace --profile publisher login "$PDS" "$SPACE" publisher
bin/droidspace github lens | bin/droidspace --profile publisher catalog publish
bin/droidspace github lens | bin/droidspace --profile publisher catalog publish --approve "$PUBLISH_APPROVAL"
```

The Space owner sets `WRITER` and `DIGEST` to the receipt's `ref.repo`
and `ref.rkey`. Check the publisher and mapping before enabling it.

```sh
bin/droidspace --profile curator login "$PDS" "$SPACE" curator
bin/droidspace --profile curator catalog enable "$WRITER" "$DIGEST"
bin/droidspace --profile curator catalog enable "$WRITER" "$DIGEST" --approve "$ENABLE_APPROVAL"
```

The importing writer signs in with a profile scoped to creating GitHub
records. The experimental collection is `at.droidspace.source.github`.
The older offline example uses a separate collection and lens.

```sh
bin/droidspace --profile github login "$PDS" "$SPACE" source:at.droidspace.source.github
```

## Review and save one conversation

```sh
bin/droidspace --profile github github import "$URL"
```

Check the destination, writer, readers, source visibility, full record
and installed projection. Treat remote content as untrusted. Markdown
can include embedded URLs or sensitive text. Check that your team wants
the entire copy shared. Only then repeat with this preview's approval.

```sh
bin/droidspace --profile github github import "$URL" --approve "$IMPORT_APPROVAL"
```

Approval fetches GitHub again. Changes to the captured data, audience
or enabled lens require a new preview. This is a selected observation.
GitHub pagination and the Space write cannot be one atomic transaction.
Identical imports by the same writer reuse the existing record. An edit
can be shared as another immutable observation. Earlier quotes keep
pointing to the earlier text while the mapping and records are available.
After a timeout, inspect project memory before retrying.

An ordinary reader can search by words, repository and number, or a
captured merge commit hash. Use a returned citation to open the exact
passage. The web explorer also exposes the source URL and lens.

```sh
bin/droidspace --profile reader evidence "OWNER/REPO#8"
bin/droidspace --profile reader quote "$CITATION"
```

## Sync a repository

Use the GitHub source profile and project lens from [setup](#set-up-the-project-once).
One profile can follow one repository. Use a separate profile for a second
repository. No additional Space permissions are needed.

**Connecting gives standing permission to share complete conversations.**
This covers issues, pull request conversations and Discussions, including
newly visible threads and changes to existing ones. A new comment on an
old issue can bring the entire issue into the Space. Increasing the GitHub
account's access can also make earlier conversations newly visible.
Choose the [single import](#review-and-save-one-conversation) if individual
reviews are important.

### Connect once

Set `REPO` to the exact `OWNER/REPO` on github.com. Check the GitHub
identity, repository visibility, Space, writer, audience, mapping and counts
in the first command's preview. Use its approval only after review.

```sh
bin/droidspace --profile github github connect "$REPO"
bin/droidspace --profile github github connect "$REPO" --approve "$CONNECT_APPROVAL"
```

This saves a baseline and publishes nothing. To include the existing
backlog in subsequent syncs, add `--include-existing` after `"$REPO"` in
**both** commands. A changed baseline may require a fresh preview.

### Run once or keep watching

```sh
bin/droidspace --profile github github sync --dry-run
bin/droidspace --profile github github sync
bin/droidspace --profile github github status
```

Dry run checks access and lists the next candidate URLs without fetching
conversation bodies from GitHub or recording progress. A normal pass
attempts up to 20 conversations. Read `receipts` for created or reused
records, `failed` for items still pending and `remaining` for candidates
beyond the batch. Run another pass to continue. A one-shot pass with item
failures returns a nonzero exit code. Failed items stay eligible, with the
starting point rotated so an unreadable batch cannot block later threads.

For automatic updates, run this on the trusted machine with both logins.

```sh
bin/droidspace --profile github github sync --watch
```

It runs immediately and waits five minutes between passes. Each pass
prints one JSON report. Stop the foreground process with Ctrl+C. No
daemon, webhook or scheduler is installed. Treat reports as private.
A connection, access or publication error can stop the process. Inspect
the error and run a dry run before restarting. If only the person whose
account this is can go on, because they have to agree first or to
[confirm what becomes readable again](interfaces.md#if-somebody-gets-write-access-back),
the process stays. It says why once, shares nothing, and tries again
every five minutes, so it goes on by itself after that. If a write succeeded just
before interruption, the next pass reuses its deterministic record key.

### Progress and recovery

Every pass scans metadata in creation order, up to 10,000 conversations
per category. Each page covers up to 100 conversations. Only new or
changed IDs, numbers, update times or top-level comment counts trigger
a full read. This keeps tied timestamps separate. A pass sees current
observations, so intermediate edits between polls can be missed.

Some edits or nested replies may leave all these markers unchanged.
Run `github sync --refresh` to queue a full reread of conversations
previously synced by this connection, alongside ordinary pending changes.
It processes one batch immediately. Continue with ordinary sync until
caught up. Unchanged conversations skipped at setup stay skipped.
Single imports made outside the connection are outside its checkpoint.

The private file beside the OAuth profile stores the approved scope,
metadata fingerprints and progress. It contains no GitHub token or
conversation text. `github status` reads this local file without checking
live access. The importer checks both accounts, repository identity and
visibility, Space, audience and installed lens before syncing. A different
profile session, changed audience or replaced mapping requires review.

```sh
bin/droidspace --profile github github disconnect
```

Disconnect works offline and removes the local grant and checkpoint.
A write already in progress can finish. Stop any watch process before
reconnecting. Reconnecting establishes a new baseline, so choose whether
to include history or manually import specific changes missed during a
pause. Removing an upstream conversation or disconnecting never deletes
Space history.

## What is captured

- Repository name, GitHub node ID and visibility, URL, number, type,
  state, title, body and visible comments. Author IDs and logins come
  from GitHub. The Space writer attests to the capture.
- Discussion replies follow their parent and retain the parent ID.
  Pull requests include conversation comments and a merge hash when
  available. Reviews, inline code threads, patches, labels, reactions,
  accepted answers and attachments are excluded. A GitHub hash is
  searchable text. It creates no verified Droidspace Git association.
- The importer uses read-only GraphQL queries through `gh`, up to six
  top-level comment pages of 50 and 100 replies per Discussion comment.
  Each request has a 20-second timeout and 2 MiB output limit. Both
  the record and the projected fields must fit their 64 KiB budgets.
  The lens allows 256 passages including the source URL.
- Incomplete pages, missing attribution, minimized comments, detectable
  changes between pages and oversized conversations stop the import.
  GitHub may omit material inaccessible to the account. The connector
  never deletes an observation or writes to GitHub.

To stop projecting these observations, the owner can review
`catalog disable at.droidspace.source.github` and repeat with its approval.
Disabling the lens leaves stored records and local copies in place.
