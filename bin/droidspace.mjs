#!/usr/bin/env node
import { setTimeout as delay } from 'node:timers/promises'
import { dirname, join } from 'node:path'
import {
  connectorState,
  login,
  loginUsage,
  logout,
  profileFile,
  restore,
} from '../src/profile.mjs'
import { UsageError } from '../src/commands.mjs'
import { archive } from '../src/archive.mjs'
import { reviewJoin } from '../src/join.mjs'
import { why } from '../src/why.mjs'
import { github } from '../src/github.mjs'
import { help as evidenceHelp } from '../src/evidence.mjs'
import {
  connectors,
  dispatch,
  exitCode,
  explain,
  groupHelp,
  helpFor,
  refused,
  statusOf,
} from '../src/dispatch.mjs'
import { githubSync, localGithub, watching } from '../src/github-sync.mjs'
import { loadLenses, previewLens } from '../src/lenses.mjs'
import { given } from '../src/refusal.mjs'
import { minding } from '../src/show-again.mjs'
import { connect } from '../src/transport.mjs'

async function input() {
  if (process.stdin.isTTY)
    throw new UsageError('Pipe the exact text or JSON through stdin.')
  const chunks = []
  let size = 0
  for await (const chunk of process.stdin) {
    size += chunk.length
    if (size > 131072) throw new UsageError('Input exceeds 128 KiB.')
    chunks.push(chunk)
  }
  return given(() =>
    new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)),
  )
}
const showLogin = (url, host) => {
  console.error(
    'Open this private sign-in link in a browser on this computer. Do not share it.',
  )
  console.error('Callback: http://' + host + '/callback\n' + url)
}
const stateDir = (profile) => join(dirname(profileFile(profile)), profile + '-state')
function reviewedLenses() {
  return loadLenses().catch(() => {
    throw new UsageError(
      'Check DROIDSPACE_LENSES. Expected a reviewed version 1 JSON file.',
    )
  })
}
// The console's own lookup, so that both show the same names. This makes no sign-in.
let identities
async function resolve(did) {
  identities ??= import('../web/oauth.mjs').then(({ createOAuth }) =>
    createOAuth('https://droidspace.at'),
  )
  return (await identities).resolve(did)
}
async function main(args) {
  const flag = args.indexOf('--profile')
  const profile =
    flag === -1 ? process.env.DROIDSPACE_PROFILE || 'default' : args.splice(flag, 2)[1]
  if (!profile || args.includes('--profile'))
    throw new UsageError('Specify one profile name.')
  const [op, service, target, role] = args
  const help = helpFor(args)
  if (help) return console.log(help)
  if (op === 'lenses') {
    const lenses = await reviewedLenses()
    if (args.length === 2 && service === 'preview') {
      const body = await input()
      const result = given(() => previewLens(lenses, body))
      if (!result)
        throw new UsageError(
          'No matching projection. Check the collection, version guard, paths, anchors and limits.',
        )
      return result
    }
    if (args.length !== 1) throw new UsageError(evidenceHelp)
    return {
      lenses: lenses.map(({ collection, version, digest }) => ({
        collection,
        version,
        digest,
      })),
    }
  }
  if (op === 'github' && ['connect', 'sync', 'status', 'disconnect'].includes(service)) {
    const store = connectorState(profileFile(profile) + '.github-sync')
    if (service === 'status' || service === 'disconnect')
      return localGithub(args.slice(1), store)
    const watch =
      service === 'sync' && args.length === 3 && target === '--watch' ? {} : null
    const pass = async () => {
      const session = await restore(profile)
      const account = await connect({ agent: session.agent })
      try {
        const mind = minding(account, session, { stateDir: stateDir(profile) })
        const given = watch ? ['sync'] : args.slice(1)
        return await mind.run(() =>
          githubSync(given, mind.account, session, { store, watch }),
        )
      } finally {
        await account.close()
      }
    }
    if (watch)
      return watching(pass, {
        wait: () => delay(300_000),
        report: (result) => console.log(JSON.stringify(result)),
        refuse,
      })
    const result = await pass()
    if (result.failed?.length) process.exitCode = 1
    return result
  }
  if (op === 'github' && service !== 'import') return github(args.slice(1))
  const source = Object.hasOwn(connectors, op) ? connectors[op] : undefined
  if (source && service === 'inspect') return source(args.slice(1))
  const local = { cwd: process.cwd() }
  if (op === 'archive' && service !== 'export')
    return archive(args.slice(1), undefined, undefined, local)
  if (op === 'why' && args.at(-1) !== '--space')
    return why(args.slice(1), undefined, undefined, local)
  if (op === 'login') {
    if (args.length !== 4) throw new UsageError(loginUsage)
    return login({ profile, service, target, role }, showLogin)
  }
  if (op === 'join')
    return reviewJoin(args.slice(1), profile, local.cwd, (config) =>
      login(config, showLogin),
    )
  if (op === 'logout' && args.length === 1) {
    await logout(profile)
    return { signedOut: profile }
  }
  const usage = groupHelp(args)
  if (usage) throw new UsageError(usage)
  const session = await restore(profile)
  const account = await connect({ agent: session.agent })
  try {
    return await dispatch(args, account, session, {
      input,
      lenses: reviewedLenses,
      cwd: local.cwd,
      stateDir: stateDir(profile),
      resolve,
    })
  } finally {
    await account.close()
  }
}
function refuse(error) {
  console.error(explain(error))
  const reason = refused(error)
  if (reason && !process.stdout.isTTY) console.log(JSON.stringify(reason))
}
try {
  const result = await main(process.argv.slice(2))
  process.exitCode ||= statusOf(result)
  if (result !== undefined)
    console.log(
      JSON.stringify(result, null, process.stdout.isTTY && !result.profile ? 2 : 0),
    )
} catch (error) {
  refuse(error)
  process.exitCode = exitCode(error)
}
