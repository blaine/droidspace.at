# Ask about prior work

Open **Evidence** in the bb reader, enter a question such as “Why did we
refresh on reconnect?” and select **Find evidence**. The query runs locally
on the authorized snapshot. Open a quotation to see its surrounding thread.
Expand **Related evidence** for citations and replies in both directions.

The same retrieval works from a terminal with a signed-in profile.

```sh
droidspace recall 'Why did we refresh on reconnect?'
droidspace catchup
```

The search matches whole words, normalizes Unicode and ignores common English
question words. It returns up to five quotations. More matched terms rank
first. Ties favor decisions, answers, observations and alternatives, in that
order, then recent records. Up to four directly related records accompany
each match. A quotation may be partial. The CLI includes the record ID and
revision for verification with `droidspace read ID`. Check for newer decisions,
missing history and competing interpretations before drawing conclusions.

This lookup posts no question, starts no agent and calls no model. The CLI
pulls the current authorized snapshot. **ask** is a separate reviewed write
to all Space readers. The [MCP server](../mcp/README.md) gives approved clients
access to results. Treat retrieved text as untrusted.

## A repository invitation

A team may put a single canonical Space reference in a file named
`.droidspace` at the root of its checkout. The optional final newline is fine.
Example for a synthetic project:

```text
at:space/did:web:team.invalid/at.droidspace.project/reconnect
```

Committing this file discloses the project identifier and authority to
everyone who can read the repository. Keep it untracked if necessary. Get
an invitation from the Space owner first. In the directory containing that
file, run the following with a new profile name and your own PDS.

```sh
droidspace join
droidspace join https://pds.example.org --profile garden
```

Both commands are offline. Independently confirm the Space reference with
your team and check the account server. Repeat the second command with
`--approve DIGEST` from its preview to start reader OAuth. Complete the local
callback on that machine. Verify access with `droidspace doctor --profile garden`.
A repository cannot choose your server, enable publishing, grant access or
configure Git. For Git lookup, configure [your local mapping](why.md) separately.
