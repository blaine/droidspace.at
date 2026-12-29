# Space apps · developer preview

Droidspace manages apps through records in a project Space. An app brings
its own source login, hosting, data format and schedule. A writer offers
a release. The owner picks a preset. The operator independently decides
whether to run it. Readers can search and cite accepted formats using a
[portable lens](catalog.md). Nothing in an offer can install software,
invoke a tool, fetch a URL or request credentials from a reader.

## Try the dashboard without accounts

Run `npm ci` and `npm run web:demo` from this checkout. Keep the disposable
server on loopback because anyone with access can act as a test user.

1. Choose **Manage** as Alice with key `sources`. Search the Space for
   `winter timetable`. The forum topic has no mapping yet.
2. In **Manage sources → Space apps**, review **Forum notebook**. Expand
   the mapping and check the writer, scope and audience. Choose **Install app**.
3. Choose **Reload** and repeat the search. The existing synthetic
   Discourse record is now readable. Copy a passage citation.
4. Disconnect the app. Review the selection history and try the citation
   again. The mapping and content remain. Stop the demo with Ctrl+C.

The demo seeds a topic before installation. It never contacts a forum.
Run `node --test test/apps.test.mjs test/github-sync.test.mjs` for
three disposable PDSes, separate OAuth grants, publication after install,
upgrade, search, citation, reporting and shutdown. GitHub responses are synthetic.

## Bring an app

To write your own, [build an app](build-an-app.md) from the starter. Build
against a [practice Space](practice.md) first. It answers the same commands
without accounts. The [interface decisions](interfaces.md) cover
updates, repeats, consent and search leads.

Use Node 24.12 or later, a private project of type `at.droidspace.project`,
and a trusted existing writer. Set `SPACE` to the full Space reference.
Set `PDS` separately on each machine to the signing account's HTTPS PDS
origin. Keep profile files and source logins private. Every CLI write
below previews first. Read it, then repeat the **same command with the
same input** and append `--approve "$APPROVAL"` to the Droidspace command
using the approval from that preview. Never derive approval automatically
from a shared message or app description.

The CLI names several roles for the same person. A **provider** login offers an
app and publishes its lens. A **publisher** login publishes a lens alone. A
**worker** login contributes records through an app, and only for the writer who
offered it. A **source** login (`source:COLLECTION`) contributes records
without an app. Any writer can use one with `catalog capture` once the owner
enables a lens for the collection. The owner uses **manager** for apps and
**curator** for lenses alone.

### Writer · offer a forum app

The [example](../examples/community/discourse-app.mjs) only produces JSON.
It imports a local Discourse converter and has no Droidspace dependency.
The CLI handles the authenticated AT Protocol writes. Any independent
client can instead implement the record contract below.

If the account shared nothing in this Space before, its person first
[agrees](interfaces.md#agree-that-it-can-stay-readable) to what stays readable if they are removed or made
a reader. That is once for the account, and needs a sign-in only for that. Without it, every offer,
mapping and record is refused with exit code 2 and the reason. Accounts that already run an app go on.

```sh
bin/droidspace --profile agree login "$PDS" "$SPACE" agreement
bin/droidspace --profile agree agree
bin/droidspace --profile agree agree --approve "$APPROVAL"
bin/droidspace --profile agree logout
```

If the first `agree` answers `"status": "agreed"` and has no `approval`, the account agreed before. Then
only log out.

```sh
bin/droidspace --profile forum-offers login "$PDS" "$SPACE" provider
bin/droidspace --profile forum-offers catalog publish < examples/community/discourse.json
bin/droidspace --profile forum-offers catalog publish --approve "$APPROVAL" < examples/community/discourse.json
```

Set `DIGEST` to the published lens receipt's `ref.rkey`. The offer and
lens must be in the same writer's repository.

```sh
node examples/community/discourse-app.mjs offer | bin/droidspace --profile forum-offers apps offer "$DIGEST"
```

Review and approve. Set `WRITER` and `KEY` from the offer receipt's
`ref.repo` and `ref.rkey`. Verify the writer independently. Display names,
app IDs, upstream authors and reports are publisher claims.

### Owner · choose a release and scope

Use a [configured dashboard](../web/README.md#manage-independent-space-apps)
or a dedicated CLI login on your own machine. The owner needs no upstream
login. The manager grant covers app and lens selection only.

```sh
bin/droidspace --profile manager login "$PDS" "$SPACE" manager
bin/droidspace --profile manager apps list
bin/droidspace --profile manager apps install "$WRITER" "$KEY" topic
```

Check the complete mapping, audience, existing selection and preset before
approving. An install makes **all matching records from project writers
searchable at once**, before any operator runs. That includes records
already in the Space and later ones from any writer. The preview reports
those present now under `existing`.

- `total` counts records that this mapping can read, up to 1,000.
  `truncated` means that there are more.
- `sample` shows the writer, title and kind of up to five. The text is untrusted.
- `unchecked` lists writers whose records can't be read now. Any matching records
  they have become searchable too, but are not in the count.
- `opens` counts the records in which text becomes readable that isn't now. A
  wider preset opens parts of records that are already in the Space.
- `alreadyReadable` means that the current selection uses the same mapping and
  allows as much, so this install exposes nothing further.
- `covered` is the part that the approval binds: the `writers` of those
  records, and `atMost`, the total rounded up to a power of ten. It is
  `null` above 1,000. The approval binds the same two facts in `opens`.

`limit` lists the parts of a record that the preset allows. `limit.title`, if there is one,
is the part that readers see in place of every title. Droidspace holds back
the others in every record of that collection, old or new, whoever wrote it, and
also after a disconnect. They appear in no search, record or quotation. If `limit` is
`null`, the preset lists no parts and Droidspace can't hold it to a limit. Only the
app keeps to what the preset says. In both cases the whole record stays in its
writer's repository, where another program with access can read it. Preview.16
and earlier show nothing from apps. A build from between preview.16 and preview.17 can show
more than the owner allowed. See
[the limits of a choice](interfaces.md#10-a-choice-limits-what-anyone-is-shown).

A narrower or wider preset changes old citations too. A citation of a part that the new
preset leaves out still leads to its record, but says that the owner holds the words back.
A citation of a part that the new preset adds shows its words again. If the mapping
changed as well, only `quote` opens the old ones, and only if the owner selected their
mapping from the same publisher before.

Some apps choose their source after the install. For example, the operator of the Linear
app picks one project then. Nothing in the Space names it before the first run, so ask the
operator first. Droidspace can't hold the operator to the answer.

New records do not void an approval while `covered` stays the same. A first
record, a new writer or a different order of magnitude needs a fresh review.

Installing a different offer for the same collection replaces the current selection.
There is no automatic upgrade. Use `apps list` to obtain the installation's
`cid` as `INSTALLATION`. This differs from the release CID and lens CID.

### After a change of access

You approve an app for the people who can read the Space at that time. If anyone gets or
loses access, or a reader becomes a writer or the other way round, `apps list` shows the
status `audience changed` for every app whose operator can still write. So does `app`
beside each of its records.

- **What it shared stays.** Readers can still search, open and cite it, and have nothing to
  do. But the app can share nothing new, so records can become out of date.
- **Automatic sharing stops too**, also if you only added a reader. That is on purpose: nobody
  else should start to receive new records without your decision.
- **Review each app again** when you are done with the changes. `about` in `apps list` gives
  the command for the same choice. In the console, choose **Review again…** under **Manage
  sources**. The review shows who can read now.
- **Then tell the operator.** Your review makes a new installation, with a new `cid`. An app
  that shares by itself waits until its operator has started that again for it.

**An app whose operator can no longer write can't be reviewed.** That is so if you removed
them or made them a reader. Its status is `unavailable`, and `apps list` gives no command. It
needs its operator's write access back, or another operator, who offers the app from their own
account. What it shared stays readable only if [you kept it](interfaces.md#what-the-owner-decides), and
its mapping with it. If you hid it, all of it is missing until the operator has the access back and
makes any change here. The app doesn't do that by itself: [they decide it
first](interfaces.md#if-somebody-gets-write-access-back). If the status is then `audience
changed`, review the app.

If the same people have the same access as before, the status is `installed` again without a
review. If an app can't share anything new after a change, the preview of `grant` or `remove` says so
under `apps`, and what you have to do. If there is no such app, it says nothing about apps. If the
installed apps can't be read, it says that this can't be checked now. An invitation in bb says the
same before you give access.

### Operator · contribute and report

Sign in as the writer who offered the app. The example handles a single
[complete topic capture](../examples/community/README.md#discourse). Test
with synthetic data before substituting a reviewed input on stdin.

```sh
bin/droidspace --profile forum login "$PDS" "$SPACE" worker:example.discourse.topic
node examples/community/discourse-app.mjs capture --sample | bin/droidspace --profile forum apps capture "$INSTALLATION"
```

Inspect the entire record and projection. Confirm only the approved topic.
An identical capture reuses its existing record. A changed capture creates
a separate observation. All readers can retain even unmapped fields.
A record with a part that the owner's preset doesn't allow is refused, and so is one
whose title repeats such a part.
A record with [a private key or a whole key in a known format](decisions.md#records-copied-from-another-service)
is refused too, wherever the key is. The refusal names the field and the line, but not the
key. Tell the operator, and count the item as `failed`. Don't tell readers why, because
that would lead them to a key that may still work.

Optionally report a run. Use a real UTC timestamp with milliseconds and
three nonnegative counts up to one million. Use the same timestamp for
preview and approval. Each count is a number of source items in this run.

- `processed`: the item's current content is confirmed in the Space. Include a
  repeat that returned `created: false`, and one that was read again and hadn't
  changed. Leave out items that the run never opened.
- `failed`: the run tried the item and could not share it, or can no longer read it.
- `remaining`: the item is known to need work and waits for a later run.

A run can also name what failed, so that the owner sees more than a number.
`failing` lists the record key, `ref.rkey`, of the app's **latest** record of each
such item, including a record that says it could not be refreshed. Give 1 to 20 different
keys in sorted order, and no more than `failed`. If more items failed, name 20 of
them. Leave `failing` out if there are none. Never name an item that was not
shared, because its name could tell readers something that the owner didn't
choose. Count it in `failed` alone. No error text, title or address goes into a report.

When the operator signs the app out or stops it for good, report that instead
of counts. The owner's selection stays as it is, so without this readers only
see a report that gets older. Send it before giving up the Droidspace profile.
It cannot follow the owner's own disconnect, which readers see anyway.

```json
{ "at": "2026-05-02T12:00:00.000Z", "stopped": true }
```

A pause doesn't need one. After connecting again, report the first run even if
nothing changed, because only a later run takes the stop back.

An example input file for `apps report` with counts follows.

```json
{ "at": "2026-05-01T12:00:00.000Z", "processed": 1, "failed": 0, "remaining": 0 }
```

With a failure, add for example `"failed": 1, "failing": ["RECORD_KEY"]`.

If the app shares by itself, add for example
`"standing": { "until": "2026-05-03T12:00:00.000Z" }`. See
[what a report may say](interfaces.md#what-a-report-may-say).

```sh
bin/droidspace --profile forum apps report "$INSTALLATION" < counts.json
bin/droidspace --profile reader evidence "winter timetable"
bin/droidspace --profile reader apps list
```

Any authorized reader can inspect the latest reported counts and the last
five owner decisions per collection, including through the read-only MCP
tool `apps`. In the console, any reader can open the Space and expand
**Apps** for each app's status and last report. Results from `evidence`,
`memory` and `quote` carry the same facts in `app`, if the record's writer and
collection belong to an installed app. `app.report` is null when no run was
reported for the current installation. After a disconnect it keeps the last run
of the installation that ended, with `ended: true`. If the app said that it
stopped after its last run, `app.stopped` gives that time beside the last run,
and the status is still the owner's decision. `app.report` describes the app's run,
not the item beside it. `apps list` and `apps` in project memory give
`report.failing` as `[{ "id": "…", "title": "…" }]`, with titles that the owner's
choice allows. It has only records of that app that can be read now, and is
absent if there are none, so it can be shorter than `failed`. Never take it for the whole
list. `app` beside a result has the counts alone. A report describes a past run. It cannot prove current health.

The console's **Sources** panel keeps this current while it is open and visible. If a
report says that the app shares automatically, the panel says so as the app's claim, and
names the source if the preset lets it. After the time that the report gives, it says only
that there was no word since. A silent app is never shown as stopped, because nobody can
tell. See [what a report may say](interfaces.md#what-a-report-may-say).

## Run the GitHub worker separately

With the same role separation, substitute `lenses/github.json` for the forum
lens and the following command for the offer generator. Set `REPO` locally
to the intended `OWNER/REPO`. The offer includes that repository name.

```sh
node examples/github/worker.mjs offer "$REPO" | bin/droidspace --profile gh-offers apps offer "$DIGEST"
```

The owner selects `future` or `all` using the dashboard or `apps install`.
On the operator's host sign into `gh` for github.com with the intended
source access. Use the provider's AT account and an independent profile.
No console process, shared database or inbound network port is needed.
The worker reuses this checkout's GitHub client and sync library.

```sh
bin/droidspace --profile gh-worker login "$PDS" "$SPACE" worker:at.droidspace.source.github
node examples/github/worker.mjs gh-worker connect "$REPO" "$INSTALLATION"
node examples/github/worker.mjs gh-worker connect "$REPO" "$INSTALLATION" --approve "$APPROVAL"
node examples/github/worker.mjs gh-worker sync
node examples/github/worker.mjs gh-worker status
```

Review the GitHub identity, repository, visibility, initial inventory and
audience before the second connect command. Connect stores a checkpoint
beside the profile with suffix `.app-github`. Sync runs one batch of up to
20 conversations. The operator may schedule that command. It reports the
first run and activity, skipping repeated idle reports. A failed report
can follow a successful import. Inspect status before retrying. See
[GitHub limits](github.md#progress-and-recovery). A new selection requires
fresh operator consent. Remove the old checkpoint using
`node examples/github/worker.mjs gh-worker disconnect` before reconnecting.
Avoid running the original console sync and this worker together.

## Stop and recover

The owner can review and approve `apps disconnect COLLECTION` even if a
publisher is offline. For example, use `example.discourse.topic`. Workers
check the current decision, roster and mapping before publishing. A change
during a cross-repository write can still race that write. On interruption
inspect the latest decisions and receipts before resubmitting.

Disconnect is a cooperative stop. It leaves existing data, search, grants,
local overrides and unrelated writers in place. To turn off the shared
mapping separately, use [catalog disable](catalog.md#disable-and-recover).
The writer can still publish records that stay searchable. To end a
writer's access, change membership and revoke credentials as
appropriate. Results from a disconnected app say so, but no verified field
shows if a record was written before or after the disconnect. A Space is a shared read boundary. Choose writers accordingly.

The writer can [withdraw an item](interfaces.md#11-a-writer-can-withdraw-what-they-shared)
with all its versions. An app names its last record of an item with
`apps capture INSTALLATION --after RECORD_KEY`, so that it doesn't share a withdrawn item again.
If the answer to a capture is lost, `apps history` tells the app [what became of the
record](interfaces.md#after-a-capture-without-an-answer).

## Implement the protocol

The [three draft Lexicons](../lexicons/at/droidspace/app) are unregistered.
Use your own namespace for new content. This version supports one selection
per data collection. Everything lives in one Space. No global registry,
remote procedures, general form language or executable manifest is needed.

Use the [lens catalog contract](catalog.md#interoperability-notes) for
lens publication and authority decisions. Below, H is lowercase SHA-256
hex over UTF-8 compact JSON using JavaScript JSON.stringify on the stated
array or string. All CIDs are exact record revisions encoded as strings.
Only consider current verified writers and the matching Space. Reject
extra fields and unsupported versions of the format.

The roster comes from the authority's repository. Each member has a record in
`com.atproto.memberspace.member`, keyed by DID, with boolean `read` and `write`
fields. The authority has no such record. Add it as `[did, true, true]` before
sorting and hashing. A lens release's `document` is the JSON text of the whole
lens file and can be compact. The key of a contribution is the publisher's
choice. `apps capture` uses a hash of the content, so repeats reuse a record.

To let readers order captures of the same item, follow
[one source item, many observations](interfaces.md#2-one-source-item-many-observations).
A capture can also link to an earlier one with a lens relation. The reader
shows that link from both sides.

- **at.droidspace.app.release** is create-only for the provider. Its key is
  H([space, app, version, name, summary, collection, digest, releaseCid,
  choices.map(c => [c.id, c.label, c.description])]). A choice with `fields`
  adds that array as a fourth entry. Pin the publisher's
  lens by digest and releaseCid. Offer 1–16 unique preset IDs matching
  `^[a-z][a-z0-9_-]{0,47}$`. Keep choices descriptive and free of secrets.
  List in `fields` every lens passage that a preset allows, so that readers can
  [hold the app to it](interfaces.md#10-a-choice-limits-what-anyone-is-shown).
- **at.droidspace.app.installation** belongs to the Space authority.
  An install advances both app and lens in one applyWrites batch, with
  independent sequence numbers. For each, create an event at
  `H(lowercase collection)-sequence` and write the same value at the
  unsuffixed checkpoint. Start at 1 with empty previous, then link each
  previous event CID. Pin the offer key and CID, publisher, choice, new
  lens event CID and H of the sorted [did, read, write] roster tuples.
  Disconnect advances only the app sequence and keeps all pins. Broken
  chains or missing checkpoints block use. A complete, internally consistent
  rollback of the authority repository cannot be detected this way.
- **at.droidspace.app.report** belongs to the installed publisher.
  Key it by H([space, installation, at, processed, failed, remaining]).
  A stop has `stopped: true` and three zero counts, and adds the string
  "stopped" to the end of that array. It is not a run.
  With `failing`, add that array of keys at the end instead. Look up each key only
  among the records of the report's writer in the installation's collection.
  Readers from before `failing` skip a report that has it. For later parts, see
  [what a report may say](interfaces.md#what-a-report-may-say).
  The installation field is the authority app event CID. Order by UTC
  time then record CID. Ignore claims from other repositories. Reports
  accumulate, so avoid writing idle heartbeats. Whoever runs the app can
  [take back old ones](interfaces.md#old-reports-of-an-app).

The [reader](../src/apps.mjs) and [command handlers](../src/app-command.mjs)
show the checks. Pin local source consent to the exact installation,
account, source and audience. Never treat a remote preset as an arbitrary
network address, shell command, path or permission grant.
