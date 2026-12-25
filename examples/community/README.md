# Offline Discourse and GitHub publishers

See also [Tangled and Colibri](protocols.md) and the
[portable catalog walkthrough](../../docs/catalog.md) for the four-tool demo,
offline converter and reviewed Space import.

Each module exports a synthetic JSON object named `sample` and a synchronous
`convert(input)` function. It returns one record or throws `TypeError`.
GitHub also exports `discussionSample`. The modules use Node built-ins only.
They read no credentials, fetch no pages and publish nothing. The reader
only needs the corresponding [version 1 lens](../../docs/lenses.md).

| Publisher                                | Collection                | Lens                             |
| ---------------------------------------- | ------------------------- | -------------------------------- |
| [Discourse topic](discourse.mjs)         | `example.discourse.topic` | [discourse.json](discourse.json) |
| [GitHub issue or Discussion](github.mjs) | `example.github.thread`   | [github.json](github.json)       |

Run from the checkout root with Node 24 and the root dependencies installed.

```sh
node --test test/community.test.mjs
node --input-type=module <<'JS'
import * as discourse from './examples/community/discourse.mjs'
import * as github from './examples/community/github.mjs'

console.log(JSON.stringify(discourse.convert(discourse.sample)))
console.log(JSON.stringify(github.convert(github.sample)))
console.log(JSON.stringify(github.convert(github.discussionSample)))
JS
```

To try an offline capture, pass the result of `JSON.parse` in place of a
sample. Review the capture and resulting record before sharing. Text can
contain private information, markup, links and instructions. Treat it as
untrusted data. Author IDs and source IDs are publisher claims. The examples
cannot verify origin, permissions, freshness or what a server withheld.

## Discourse

For a small topic on a server you trust, set `ORIGIN` to its HTTPS origin
and `TOPIC` to the numeric topic ID. This example uses a public read
without credentials or redirects. Run with pipe failure detection, for
example `set -o pipefail` in Bash. It requires curl and jq.

```sh
curl --fail --silent --show-error --max-time 30 --max-filesize 2097152 \
  "$ORIGIN/t/$TOPIC.json?include_raw=true" |
  jq --arg origin "$ORIGIN" '{origin: $origin, topic: .}' |
  node examples/community/convert.mjs discourse > discourse-record.json
```

Inspect the output before considering a separate `catalog capture`. A
forum may restrict raw text or return only a subset of posts. In that
case this converter refuses the capture.

Wrap the [single topic response](https://docs.discourse.org/#tag/Topics/operation/getTopic)
in `{ "origin": "https://forum.example", "topic": ... }`. The origin is
capture metadata, a canonical HTTPS origin without a trailing slash. Assume
one forum per origin. The example uses `/t/{id}.json?include_raw=true`.
Discourse documents [requesting raw text](https://meta.discourse.org/t/raw-instead-of-cooked-for-topic-responses/59224)
and defines the [post fields and raw visibility rules](https://github.com/discourse/discourse/blob/main/app/serializers/post_serializer.rb).

A [topic stream can contain more IDs than loaded posts](https://meta.discourse.org/t/api-getting-all-posts-in-a-topic/41018).
Supply a complete small topic or assemble its posts offline first.
`posts_count`, `post_stream.stream` and `post_stream.posts` must agree.
Every ID must match exactly one post in this topic. Stream order determines
passage order. Post numbers must increase from 1, with gaps allowed.
Only regular topics and visible, undeleted type 1 posts with positive
numeric IDs and nonblank `raw` text are supported. Cooked HTML is ignored.

The first post supplies the topic actor. The origin scopes user IDs and
topic IDs. Each anchor adds the native post ID to the topic identity.
Treat these strings as opaque identifiers. The lens omits
reply links, rendered HTML, attachments, reactions and edit history.

## GitHub

For an account you control, use an authenticated [GitHub CLI](https://cli.github.com/manual/gh_api)
to read one thread. Set `OWNER`, `REPO` and `NUMBER` to your repository
owner, name and thread number. Use `-F discussion=true` for a Discussion.
Run in a private directory with pipe failure detection and adjust the
file paths if needed. The query was checked against the GitHub schema
in `@octokit/graphql-schema` 16.0.0. Live responses were not tested.

```sh
gh api graphql --hostname github.com \
  -F query=@examples/community/github.graphql \
  -f owner="$OWNER" -f repo="$REPO" -F number="$NUMBER" -F discussion=false |
  node examples/community/convert.mjs github > github-record.json
```

The [query](github.graphql) only reads. Review the output before any
separate `catalog capture`. If a page is incomplete, the converter refuses it.

Use a GitHub.com GraphQL response with `data.repository.id` and exactly
one of [`issue`](https://docs.github.com/en/graphql/reference/issues#issue)
or [`discussion`](https://docs.github.com/en/graphql/reference/discussions#discussion).
The samples show the complete required nesting. Select the following fields.

- Select `__typename`, `id`, `number`, `title`, `body`, `author` and `comments`
  on the issue or Discussion.
- Select `id`, `body`, `author` and `isMinimized` on each
  [issue comment](https://docs.github.com/en/graphql/reference/issues#issuecomment)
  or [Discussion comment](https://docs.github.com/en/graphql/reference/discussions#discussioncomment).
  Include a `replies` connection on every top-level Discussion comment,
  even when empty. Only one reply level is supported.
- For each author, select `author { login ... on Node { id } }`. The
  converter uses the node ID. It ignores mutable logins.
- For each comments or replies connection, select `nodes`, `totalCount`
  and `pageInfo { hasNextPage hasPreviousPage }`. Only a
  [single complete page](https://docs.github.com/en/graphql/guides/using-pagination-in-the-graphql-api)
  of up to 100 nodes per connection is accepted. Both flags must be false
  and the count must match the array length.

The converter rejects GraphQL errors, missing authors, blank bodies,
minimized comments, repeated comment IDs and IDs with whitespace or slashes.
It scopes the body anchor by type and node ID and appends each comment's
node ID for its anchor. Repository node ID and local number stay in the
record. The lens flattens replies immediately after each parent and omits
reply links, accepted answers, state, labels, reactions, attachments and
edit history.

## Bounds and gaps

Both converters enforce the [lens limits](../../docs/lenses.md#validation-and-limits)
of 256 passages and 64 KiB of selected UTF-8 strings, including repeated
attributions. Titles allow 1,024 bytes and anchors and author IDs allow
512 bytes each. Oversized captures fail without truncation. A matching
count cannot detect a consistently filtered snapshot or recover deleted
content. Neither example invents a source revision or copies unrelated API
fields into the record.
