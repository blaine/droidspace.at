# Practice Space

Try an app, a reader or an agent against a real private Space without an
account. The practice Space runs three disposable people on three local
servers and answers the same commands as the CLI. Everything in it is
synthetic and disappears when it stops.

From a checkout after `npm ci`, choose a new directory and leave this running.

```sh
npm run practice -- /tmp/practice
```

| Path                               | Use                                                                                                  |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `/tmp/practice/droidspace`         | The CLI, with every profile                                                                          |
| `/tmp/practice/reader/droidspace`  | The CLI for a reader and nothing else. Hand this folder to an agent you are testing.                 |
| `/tmp/practice/checker/droidspace` | The same for a second person, who checks what the first one cites.                                   |
| `/tmp/practice/practice.json`      | The Space reference, each person's DID and PDS, and where these DIDs are resolved                    |
| `/tmp/practice/log.jsonl`          | Every command, whether it succeeded, and the count, record IDs and CIDs it returned. No result text. |

Alice owns the Space, Bob can write and Carol can read. The profiles `owner`,
`writer` and `reader` are ready. So is `checker`, a read-only sign-in for Alice. Add others exactly as in [Space apps](apps.md),
using a PDS address from `practice.json` to choose the person. `logout` ends one and frees its name. It
needs a `--profile`, and refuses `reader` and `checker`, because their folders can't sign in again.

```sh
cd /tmp/practice
./droidspace --profile offers login "$BOB_PDS" "$SPACE" provider
./droidspace --profile offers catalog publish < lens.json
./droidspace --profile reader evidence "winter timetable"
```

**Bob has already agreed** that what Bob shares
[can stay readable](interfaces.md#agree-that-it-can-stay-readable), so an app and its tests can
share at once. A new account in a real Space hasn't. To see that too, add `--new-writer` when you
start the Space. Bob then has to agree first, as in [Build an app](build-an-app.md#2-sign-in).

Sign-in needs no browser here. Reviews and approvals work as they do for real.
An app that takes the path of a `droidspace` command can use this one. The
command needs Node and imports nothing from this checkout, so an app that
passes here has not relied on Droidspace's internals.

An agent that speaks MCP can read the same Space. See
[Droidspace MCP](../mcp/README.md#try-it-without-an-account).

The folder is a file exchange. Any process that can write to it can act as
its profiles, so keep it private. The reader folder limits which commands are
accepted, but a test subject that can also read the parent folder can use the
other profiles. The Space stops after two hours, or after the number of
minutes given as a second argument. Ctrl+C stops it sooner. If its process is
killed, commands say that it has stopped after a minute. Delete the folder
afterwards. GitHub sync, archives of a live bb session and the web console are
not part of it.

## Keep one running

These commands start a practice Space that outlives the shell, add the story
described below and stop it again. It stops by itself after a day, or after
`--minutes`. `--new-writer` works here too, but not together with the story, because Bob shares it.

```sh
npm run practice:start -- /tmp/kept --readers /tmp/kept-readers \
  --linear PATH_TO_LINEAR_APP --github PATH_TO_GITHUB_APP --crowd
npm run practice:stop -- /tmp/kept
```

`--readers` puts the `reader` and `checker` folders somewhere else, so the
person or agent you test isn't handed a path to the answers. Everyone here runs
as the same system user, so this hides the other files and doesn't protect
them. Stopping ends the accounts and keeps the folder and its log until you
delete them.

**From another checkout or a sandboxed agent.** A caller runs
`/tmp/kept-readers/reader/droidspace` from any directory. It needs Node, and
permission to write to that folder, because each command is a file placed there.
It needs no network, so a sandbox that gives every command its own network
doesn't matter. For Claude Code, choose a path under the sandbox's `$TMPDIR`.
Run `practice:start` itself outside any such sandbox, which would
otherwise end the servers together with the command.

## Fill it with a story

To test whether someone new can find an answer, start from a Space that holds
one. This adds the history of an invented feature.

```sh
node scripts/practice-seed.mjs /tmp/practice PATH_TO_LINEAR_APP PATH_TO_GITHUB_APP
```

Issues and reviews go through checkouts of the separate Linear and GitHub apps.
Each app runs as its own process against synthetic sources, with no account and
no network. The rest uses the commands above. The Space then holds:

- a finding, a rejected alternative and the decision that followed;
- an issue observed twice, where the later observation changes the answer;
- a pull request with a blocking review, and a commit linked to the decision;
- a handoff that cites the issue, the review and a forum topic;
- the forum topic itself, which can no longer be read because its mapping was
  switched off afterwards;
- later evidence that contradicts the decision;
- an issue that shares words with the story and answers none of it; and
- one fact in a conversation of its own, which nothing else cites.

Alone, the story is small enough to read in full. Add `--crowd` to surround it
with about 420 records of unrelated work: conversations, decisions, handoffs
and issues, half of them newer than the story. They share everyday words with
it, such as "clock" and "pump", and are the same on every run. This takes three
to seven minutes, depending on the machine.

`seed.json` lists the ID, CID and writer of each record, so a run can be scored
against `log.jsonl`. Keep `seed.json` and the `sources` folder away from the
test subject.

## Watch the whole path

```sh
npm run demo:feature -- PATH_TO_LINEAR_APP PATH_TO_GITHUB_APP
```

This starts its own practice Space, fills it with that story and traces it with
the reader folder alone. It goes from a question to one comment, its author and
citation, then to the decision and commit. It shows later evidence that cites
the decision, checks an earlier handoff again and asks an unrelated question.
The run takes about a minute, stops at the first step that fails and
deletes everything afterwards.
