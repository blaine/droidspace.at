# Field Notes

A mapping team tests its offline route viewer on Juniper Ridge. Two observers
write exactly the same sentence at different stops. Which one did the reviewer
quote, and which engineering decision were they testing?

[Field Notes](app.mjs) is a synthetic outside publisher. It creates a survey
with an authenticated Space client under the example collection
`org.example.fieldnotes.survey`. The publisher chooses the record key and
data shape and imports no Droidspace code. It links the survey to the
reviewed decision by Space, writer, collection, key and CID.

The **only file the reader needs from Field Notes** is the reviewed
[lens](lenses.json). It maps the trip name and leader, keeps each observer's
stop tag as a passage anchor and turns the pinned decision into a navigable
`tests` link. GPS and battery telemetry stay out of the projection. The
underlying Space record still contains them. The publisher's repository
identifies the writer, while observer names are claims made by the publisher.

## Reproduce the independent install

From the checkout root, using Node 24.12, npm 11 and Git, run

```sh
npm ci
node --test test/independent-lens.test.mjs
```

The [test](../../test/independent-lens.test.mjs) starts three disposable
local PDSes and creates separate OAuth sessions for a project owner, the
outside publisher and a reader. No existing account is needed.

1. Publish a decision and a survey. The reader initially sees only native
   project history.
2. Load the JSON file into that same reader. Browse the survey, follow its
   decision and search for `restored trail`. Resolve the two different
   citations after reopening the reader.
3. Create a byte-identical copy and edit only the original's battery data.
   The old citation stops resolving despite the unchanged visible text.
   The test also exercises deletion, lens replacement, unrecognized formats,
   incorrect pins, writer demotion and reader removal.

The test cleans up its project. To try the same reader against **your own
test Space** already containing these records, supply a reviewed local file
and an authorized [CLI profile](../../docs/cli.md).

```sh
export DROIDSPACE_LENSES="$PWD/examples/field-notes/lenses.json"
bin/droidspace --profile project memory
bin/droidspace --profile project evidence restored trail
bin/droidspace --profile project quote "$CITATION"
```

Use the exact `citation` from a search match as `CITATION`. Unset
`DROIDSPACE_LENSES` to remove this mapping from subsequent CLI reads.
Removing a mapping leaves the source records intact.

To adapt this example, use a collection in your application's namespace,
stable source IDs for anchors, and an explicit source format guard.
See [authoring lenses](../../docs/lenses.md). The example assumes a PDS
that accepts the additional collection and a publisher with permission
to create it. The collection is synthetic and has no public registration.
