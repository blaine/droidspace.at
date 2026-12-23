# Start a project with a friend using the CLI

From a trusted [source checkout](../README.md#try-it-without-an-account), run `npm ci` once.

Each participant needs a Spaces-enabled PDS with OAuth, an account and a
browser. Use separate accounts and separate OS users or machines. If you use
a remote bb server, run the CLI there and [forward the callback port](hosting.md#remote-bb-servers).
For normal use, keep the checkout in place. Run these lines in each shell
from its root after `npm ci`.

```sh
export PATH="$PWD/bin:$PATH"
export DROIDSPACE_PROFILE=garden
droidspace help
```

## 1. Create the Space

The owner substitutes their PDS origin and a project key. Open the private
sign-in link in your browser and verify the permissions. Keep the returned
Space URI. Only the owner runs `create`, once per project.

```sh
droidspace login https://owner-pds.example.org garden owner
droidspace create
droidspace doctor
```

## 2. Invite a writer

Verify your collaborator's account DID with them independently. Replace
the example below. For read-only access use `reader` in both the grant and
the collaborator's login. Check the existing audience and intended change,
then paste the full `approval` digest into the second command.

```sh
MEMBER='did:web:writer.example.org'
droidspace grant "$MEMBER" writer
droidspace grant "$MEMBER" writer --approve REPLACE_WITH_REVIEWED_DIGEST
droidspace members
```

Send the exact Space URI and role privately. New readers can see available
earlier history. Anyone who can run commands with your credentials can also
generate approval digests. Keep approval under human control.

## 3. Join from a different account

The collaborator replaces the URI with the one they received and signs in
at **their own** PDS. The URI alone grants no access.

```sh
SPACE='at:space/did:web:owner.example.org/at.droidspace.project/garden'
droidspace login https://writer-pds.example.org "$SPACE" writer
droidspace doctor
```

Check the account, destination and member DIDs on both machines. A successful
login alone cannot confirm project access. If access fails, compare the DID
from `droidspace whoami` with the owner's roster.

## 4. Verify a first exchange

On a writer's machine, preview the exact exchange. Review every field.
CLI sharing sends the text you supply without the bb plugin's filtering.
Only repeat with the returned digest if all readers should see it.

```sh
PAIR='{"title":"Reconnect","prompt":"What if a notification is lost?","reply":"Refresh the snapshot on reconnect."}'
printf '%s' "$PAIR" | droidspace share investigation turn-1
printf '%s' "$PAIR" | droidspace share investigation turn-1 --approve REPLACE_WITH_REVIEWED_DIGEST
```

On the other machine run `droidspace search reconnect`. Check the writer
DID and reply. Discovery between PDSes can take time. For another exchange
in the same thread keep the title and thread key and choose a new turn key.
Turn keys are unique per writer across the project.
