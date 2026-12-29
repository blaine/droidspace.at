# A Droidspace app

This app shares items from one source with a project Space. Any reader can then
search and cite them. It runs on the operator's machine, uses only the Node.js
standard library and talks to Droidspace through its command.

```sh
npm test
node bin.mjs inspect sample.json full task-1
node bin.mjs --help
```

Test the whole life of the app in a disposable project. Give the absolute path
of a trusted Droidspace checkout after `npm ci`. This takes about a minute.

```sh
npm run practice -- /path/to/droidspace.at
```

## Make it yours

| File                        | What to change                                         |
| --------------------------- | ------------------------------------------------------ |
| `src/source.mjs`            | How to open, list and read your source                 |
| `src/record.mjs`            | What a record looks like, the presets and the offer    |
| `lens.json`, `lexicon.json` | How readers read that record, and its schema           |
| `test/example.mjs`          | A synthetic source for the tests, and how to change it |
| `sample.json`               | The invented items that `test/example.mjs` reads       |
| `README.md`, `package.json` | The `inspect` command above, and the description       |

The rest is the same for every app: the port to the command (`src/port.mjs`), the
comparison with the consent (`src/manager.mjs`), the order of observations
(`src/observe.mjs`), private state (`src/store.mjs`) and runs (`src/sync.mjs`).
`src/lost.mjs` finds out what became of a write whose answer was lost, so that nothing that
somebody withdrew comes back by itself. For that it needs a Droidspace that has `apps history`,
so 0.10.0-preview.18 or a later one. `test/sequences.test.mjs` mixes edits, withdrawals and lost
answers at random. For a longer look, set `SEQUENCES=5000` and another `SEED`.

A run stops if the account has to do something itself first, such as agreeing that what it shares can
stay readable. `status` then has the reason under `stopped`. If you schedule runs, watch for that.

The full guide is `docs/build-an-app.md` in the Droidspace repository.

State is in a folder named after the app in your home directory, readable only by
you. This code started from the Droidspace starter, licensed under Apache-2.0.
