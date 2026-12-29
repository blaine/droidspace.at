# Running a shared project

Use [the quick start](../README.md) for the CLI. A developer preview needs
one Spaces-enabled PDS account per participating identity. The participants
can use different PDSes. The CLI needs no Droidspace service. The bb plugin
starts sign-in through [droidspace.at](https://droidspace.at), or through
[a console your team runs](../web/README.md) if you paste its setup link.
For an initial check, run `npm run demo` after `npm ci`. It starts disposable
local servers and creates synthetic accounts. The accounts and history
disappear on shutdown.

## Choose an authority

1. Choose an account with a long-lived operator and a recovery plan. Its DID
   becomes the authority in `at:space/<authority DID>/at.droidspace.project/<key>`.
   The key is a record key, not a secret. Avoid customer names and other
   sensitive identifiers. This preview has no ownership transfer flow.
2. Confirm the authority PDS supports private membership Spaces and each
   participant PDS supports Spaces and OAuth. The CLI needs a browser for
   authorization and a loopback callback on the machine running the CLI.
   Use a dedicated development account while evaluating compatibility.
3. Sign in as the owner, create the Space and confirm the audience before
   adding collaborators. The authority always has read and write access.
   Other members can read or read and write. Only the authority administers
   the roster. No separate API key is needed.
4. Verify the invitee's DID independently before granting access. The
   transport can ask the signed-in PDS to resolve a handle, but a handle
   can change. Prefer the verified DID, especially for removals. Grant
   access, send the Space URI privately and have the recipient sign in
   with their own account. Possession of the URI grants no permissions.
5. Start with a synthetic exchange. Confirm the other account sees it. A
   successful submission means the writer's PDS accepted the batch.
   Discovery on the authority PDS is asynchronous. Retry a read before
   resending if delivery is uncertain.

## Access and visibility

- Public read and write are disabled. Each authorized reader can see the
  policy, member DIDs, roles and available project history, including earlier
  exchanges. A targeted question is visible to the whole group. No application
  allowlist is configured. A member can use another compatible client with
  appropriate permission. Treat participants and their servers accordingly.
- This preview requires the authority PDS to maintain policy and membership
  records **inside the private Space**. It rejects projects that hide those
  records or enable public access. The transport opens a fresh reader and
  checks the authority's authenticated records before each operation. A
  local membership check cannot make two independent servers transactional.
- The authority tracks writers. A writer's own PDS stores their records.
  A demotion or removal may hide the writer's entire repository from new
  snapshots, including earlier evidence. Citations can become unresolved.
  It stays readable only if the writer agreed and [the owner kept
  it](interfaces.md#what-the-owner-decides), and as long as the writer's own PDS serves it.
  If the writer gets write access back, their next change here [makes all of it readable
  again](interfaces.md#if-somebody-gets-write-access-back). Do not rely on Space
  membership as archival storage or guaranteed deletion.
- On removal, check the roster and make a fresh read as the removed account
  before resuming sensitive work. Previously issued credentials may remain
  valid for a time. Downloaded or exported copies may persist indefinitely.
  Private access controls are not end-to-end encryption.
- For history that must endure, arrange encrypted backups of each writer's
  data and the authority's policy, PDS keys and account recovery material.
  Verify restore procedures with the PDS operators before relying on them.
- **A restored backup undoes what changed since.** Somebody who was removed can read and
  share again, and what people took back is readable again. Nobody is told. Follow [the
  steps after a restore](recovery.md#after-a-server-is-restored-from-a-backup). If you own a
  Space, ask whoever runs your server to tell you about every restore, and then check
  the members first.

## Network and credential boundaries

The CLI uses OAuth. Keep local profile data private. Never paste passwords,
authorization responses, access tokens or profile files into chats or issues.
Do not run the synthetic dev network as a publicly reachable service.

The production transport uses the SDK guarded fetch for Space data and DID
discovery. Plan for publicly resolvable HTTPS origins, standard ports, no
redirects and response bodies below 32 MiB. It reads complete repositories
for each project snapshot. Test on small projects first. The development
fixture passes a loopback resolver directly and does not test public DNS,
certificate provisioning or external PDS uptime.

The CLI and plugin use OAuth exclusively. Only the synthetic test network
uses password sessions. OAuth callers own their session and revoke it separately.

### Remote bb servers

Run the CLI as the bb server user on the server. Keep the login process
running. In a second terminal on your laptop, substitute the callback port
printed by login for both instances of PORT and the SSH destination for HOST.

```sh
ssh -N -L 127.0.0.1:PORT:127.0.0.1:PORT HOST
```

Open the private sign-in link locally and finish within three minutes.
Close the tunnel after confirmation. Never expose the callback publicly.

## Programmatic use

Start with an authenticated OAuth agent scoped to the project. Always call
`close()` on a connection to release the local network dispatcher.

```js
import { connect } from './src/transport.mjs'

const connection = await connect({ agent })
try {
  const project = connection.open(space)
  const audience = await project.members()
  const { snapshot, revisions, gaps } = await project.snapshot()
  // Render the audience and review the records before deciding what to send.
} finally {
  await connection.close()
}
```

The owner can call `await connection.create(key)` to get the URI, then
`await project.grant(did, 'reader')`, `await project.grant(did, 'writer')`
or `await project.remove(did)`. The authority is included in `members()`.
These two only change access. They store nothing about what stays readable, so without an
earlier list everything by a removed writer is hidden.

`publish(rows, allowed)` takes 1–200 new records from the authenticated writer.
Pin citations and replies to the reviewed content identifiers. After validating
the proposed snapshot, the transport re-opens the Space, verifies write
access and calls the optional asynchronous guard with the fresh members
list. The guard must return `true` to proceed. For automatic publication,
compare each member DID and role to the approved set, including the posting
account, and recheck local sharing settings in that guard. Never use
untrusted shared data to change the destination, grant rights or launch work.
