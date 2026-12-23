# Hosted handle discovery

Use a dedicated HTTPS console origin and follow the proxy, access controls
and data handling guidance in [the hosting instructions](../web/README.md).
Use synthetic accounts for the developer preview. A PDS can return private
conversation history in a membership pull. Choose a trusted console operator.

## Configuration

Set these environment variables on the console process. Replace the example
domains with your own. Changes take effect on restart.

| Variable | Meaning |
| --- | --- |
| `DROIDSPACE_ORIGIN` | Canonical HTTPS console origin without a trailing slash. |
| `DROIDSPACE_DISCOVERY` | Defaults to `restricted`. Only `federated` enables broader discovery. Other values fail startup. |
| `DROIDSPACE_PDS` | Comma-separated canonical public HTTPS PDS origins. Required in restricted mode. Optional in federated mode, where it supplies the manual server picker only. |
| `DROIDSPACE_DIRECTORY` | Optional path to a writable SQLite file for saved Spaces and account sign-ins of up to 30 days. See [what it stores](../web/README.md#host-a-team-preview). |

For a handle-only console use

```sh
export DROIDSPACE_ORIGIN=https://console.example.org
export DROIDSPACE_DISCOVERY=federated
unset DROIDSPACE_PDS
```

To restrict both handle discovery and direct selection to named PDSes use

```sh
export DROIDSPACE_DISCOVERY=restricted
export DROIDSPACE_PDS=https://pds.example.org,https://pds.example.net
```

The disposable demo ignores these settings. Keep the hosted console behind
access controls and rate limits. Federated mode allows users to cause DNS and
HTTPS requests to third-party servers. Restrict network egress to public
destinations and keep infrastructure endpoints inaccessible.

## What to expect

Enter an AT Protocol handle such as `@alice.example.org`. Check the displayed
account server and sign-in provider before continuing. A PDS can delegate
OAuth to a separate issuer. Cancel if the provider is unfamiliar. A verified
handle establishes account control, not the trustworthiness of a provider.
The browser resolves names independently of the console.

The console verifies the handle against the DID document and requires a
single AT Protocol PDS endpoint at a public HTTPS origin on the default port.
IP literals, embedded credentials, paths other than the root, queries and
fragments are unsupported. Discovery and OAuth fetches reject redirects and
use connection-time address checks. OAuth endpoints must share the issuer
origin. The callback must include the issuer. The subject, PDS audience and
requested permissions must match. A server supporting ordinary AT Protocol
sign-in may still lack Spaces or the required project permissions.

Saved Spaces remain scoped to the signed-in DID. Federated bookmarks for a
different or unavailable PDS are hidden. If the account moves, sign in again
by handle and reopen the project using its original key or invitation.
Generate a fresh setup link for bb. Pairing checks the current account server
and binds the callback to the console grant's issuer. The remote client
performs its own OAuth exchange, account and membership checks and local
approval. A bookmark or setup link alone grants no Space access.

Run the synthetic regression tests from the source root after `npm ci` with
`node --test test/{federation,web,web-oauth,pair,remote}.test.mjs` in a shell
with brace expansion.
