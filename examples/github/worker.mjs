// Standalone worker. Run under the provider's OS account, with its own gh
// login, OAuth profile and checkpoint. No console, inbound port or callbacks.
import { appState, workerSession, reportRun } from '../../src/app-command.mjs'
import { activeApp, offerKey } from '../../src/apps.mjs'
import { appRelease } from '../../src/namespace.mjs'
import { UsageError } from '../../src/commands.mjs'
import { lens, target } from '../../src/github.mjs'
import { githubSync, localGithub } from '../../src/github-sync.mjs'
import { connectorState, profileFile, restore } from '../../src/profile.mjs'
import { connect } from '../../src/transport.mjs'

const help = `node examples/github/worker.mjs offer OWNER/REPO
node examples/github/worker.mjs PROFILE connect OWNER/REPO INSTALLATION_CID [--approve HASH]
node examples/github/worker.mjs PROFILE sync | status | disconnect`
const changed =
  'Check the installed GitHub offer, writer, scope, audience and repository. Review a new connection if anything changed.'
export function githubOffer(name) {
  target(name, true)
  return {
    app: 'at.droidspace.bridge.github',
    version: 1,
    name: 'GitHub',
    summary:
      'Sync issues, pull requests and Discussions from ' +
      name.toLowerCase() +
      '. Report counts after the first run and on activity.',
    choices: [
      {
        id: 'future',
        label: 'New and changed conversations',
        description:
          'Start at the first operator-approved inventory. A later change can copy the entire conversation, including earlier comments.',
      },
      {
        id: 'all',
        label: 'Include existing conversations',
        description:
          'Copy existing conversations and future changes, including comments. Edits and deletions leave earlier copies in the Space.',
      },
    ],
  }
}
export async function runWorker(args, account, session, { store, read }) {
  const [op, name, installation, ...flags] = args
  if (session.role !== 'worker:' + lens.collection || session.identifier !== account.did)
    throw new UsageError(changed)
  if (
    op === 'connect' &&
    installation &&
    (flags.length === 0 || (flags.length === 2 && flags[0] === '--approve'))
  ) {
    // Only an operator-supplied repository can ever reach gh. Reconstruct
    // its exact offer before consulting the source or accepting consent.
    const offer = githubOffer(name)
    const { space } = session
    const state = await appState(account.open(space), space)
    const current = activeApp(state, lens.collection, account.did, installation)
    const releaseCid = state.lenses.heads.get(lens.collection)?.releaseCid
    if (
      state.partial ||
      !current ||
      current.offer.key !==
        offerKey({
          $type: appRelease,
          space,
          ...offer,
          collection: lens.collection,
          digest: lens.digest,
          releaseCid,
        })
    )
      throw new UsageError(changed)
    return githubSync(
      [
        'connect',
        name,
        ...(current.choice === 'all' ? ['--include-existing'] : []),
        ...flags,
      ],
      account,
      workerSession(session, installation),
      { store, read },
    )
  }
  if (op !== 'sync' || args.length !== 1) throw new UsageError(help)
  const saved = await localGithub(['status'], store)
  const cid = saved.policy?.installation?.installationCid
  if (!cid) throw new UsageError(changed)
  const result = await githubSync(['sync'], account, workerSession(session, cid), {
    store,
    read,
  })
  if (!saved.lastRun || result.pending || saved.lastRun.failed || saved.lastRun.remaining) {
    try {
      result.report = await reportRun(account, session, cid, {
        processed: result.receipts.length,
        failed: result.failed.length,
        remaining: result.remaining,
      })
    } catch {
      result.warning =
        'Sync finished but its report could not be verified. Check the installation and saved receipts.'
    }
  }
  return result
}
async function main([profile, ...args]) {
  if (profile === 'offer' && args.length === 1) return githubOffer(args[0])
  if (!profile || !args.length) throw new UsageError(help)
  const store = connectorState(profileFile(profile) + '.app-github')
  if (['disconnect', 'status'].includes(args[0])) return localGithub(args, store)
  const session = await restore(profile)
  const account = await connect({ agent: session.agent })
  try {
    return await runWorker(args, account, session, { store })
  } finally {
    await account.close()
  }
}
if (import.meta.main) {
  try {
    const out = await main(process.argv.slice(2))
    console.log(JSON.stringify(out, null, 2))
    if (out.failed?.length || out.warning) process.exitCode = 1
  } catch (error) {
    console.error(
      error instanceof UsageError
        ? error.message
        : 'Check the worker profile, Space and gh login. Inspect status before retrying.',
    )
    process.exitCode = 1
  }
}
