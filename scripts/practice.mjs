// A disposable project Space on this machine, driven by the documented CLI
// commands from any number of separate processes. All accounts are synthetic.
// Commands arrive as files, so a caller needs no network access.
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { UsageError } from '../src/commands.mjs'
import {
  dispatch,
  exitCode,
  explain,
  helpFor,
  refused,
  statusOf,
} from '../src/dispatch.mjs'
import { loadLenses } from '../src/lenses.mjs'
import { profileTarget, targetSpace } from '../src/profile.mjs'
import { withProject } from '../test/trail-network.mjs'

// The caller's half has no imports from this checkout, so it can be handed over.
const shim = `#!/usr/bin/env node
import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
const at = (name) => import.meta.dirname + '/' + name
// The server touches this file every second. One left by a crash goes stale.
const up = () => Date.now() - (statSync(at('ready'), { throwIfNoEntry: false })?.mtimeMs ?? 0) < 60000
const stopped = () => { console.error('This practice Space has stopped.'); process.exit(1) }
async function send(request) {
  if (!up()) stopped()
  const id = randomUUID()
  writeFileSync(at('in/' + id + '.tmp'), JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), ...request }))
  renameSync(at('in/' + id + '.tmp'), at('in/' + id + '.json'))
  while (!existsSync(at('out/' + id + '.json'))) { if (!up()) stopped(); await sleep(20) }
  const reply = JSON.parse(readFileSync(at('out/' + id + '.json'), 'utf8'))
  rmSync(at('out/' + id + '.json'))
  return reply
}
async function read() {
  let input = ''
  if (!process.stdin.isTTY) for await (const part of process.stdin.setEncoding('utf8')) if ((input += part).length > 131072) { console.error('Input exceeds 128 KiB.'); process.exit(2) }
  return input
}
// Like the real CLI, read stdin only for a command that needs it. Some callers
// never close it.
let reply = await send({})
if (reply.wants === 'input') reply = await send({ input: await read() })
const { code, text, found, reason } = reply
// Results are JSON on one line. Only a person at a terminal needs it indented.
const shown = !code && process.stdout.isTTY && /^[[{]/.test(text) ? JSON.stringify(JSON.parse(text), null, 2) : text
if (!code) process.stdout.write(shown + '\\n')
else {
  process.stderr.write(text + '\\n')
  if (reason && !process.stdout.isTTY) process.stdout.write(JSON.stringify(reason) + '\\n')
  process.exitCode = code
}
if (found) process.exitCode = found
`

function desk(dir) {
  for (const path of [dir, join(dir, 'in'), join(dir, 'out')])
    mkdirSync(path, { recursive: true, mode: 0o700 })
  writeFileSync(join(dir, 'droidspace'), shim, { mode: 0o700 })
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}\n')
  let beat
  return {
    open() {
      const touch = () => writeFileSync(join(dir, 'ready'), '')
      touch()
      beat = setInterval(touch, 1000)
    },
    take: () =>
      readdirSync(join(dir, 'in'))
        .filter((name) => name.endsWith('.json'))
        .map((name) => {
          const path = join(dir, 'in', name)
          const request = JSON.parse(readFileSync(path, 'utf8'))
          rmSync(path)
          return { ...request, name }
        }),
    reply(name, value) {
      const temporary = join(dir, 'out', name + '.tmp')
      writeFileSync(temporary, JSON.stringify(value))
      renameSync(temporary, join(dir, 'out', name))
    },
    close() {
      clearInterval(beat)
      rmSync(join(dir, 'ready'), { force: true })
    },
  }
}

const wantsInput = Symbol('wants input')

// What a query gave back, without its text, so a run can be scored later.
export function returned(value) {
  const rows = new Map()
  const visit = (item, section) => {
    if (!item || typeof item !== 'object') return
    if (/^[a-f0-9]{64}$/.test(item.id) && item.ref) {
      const cid = item.ref.cid ?? item.revision
      rows.set([section, item.id, cid].join(), { in: section, id: item.id, cid })
    }
    for (const child of Object.values(item)) visit(child, section)
  }
  for (const [section, child] of Object.entries(value ?? {})) visit(child, section)
  const { outcome, total, omitted } = value ?? {}
  return { outcome, total, omitted, returned: [...rows.values()] }
}

/**
 * Serves until stopped or until dir/stop exists. dir/droidspace has every role.
 * The reader and checker folders each hold one read-only profile, for two
 * different people. They can go elsewhere, away from the rest. Bob has agreed that what Bob
 * shares can stay readable, so that apps and their tests can share at once. With `newWriter`,
 * Bob hasn't, like everybody whose account is new in a Space.
 */
export async function practice(
  dir,
  stopped,
  ready = () => {},
  readers = dir,
  { newWriter = false } = {},
) {
  dir = resolve(dir)
  readers = resolve(readers)
  for (const path of new Set([dir, readers]))
    if (existsSync(path) && readdirSync(path).length)
      throw new UsageError('Choose an empty or new directory.')
  async function serve({ space, plc, people, signIn, settle }) {
    const owned = desk(dir)
    const desks = [[owned, null]]
    for (const only of ['reader', 'checker']) desks.push([desk(join(readers, only)), only])
    const profiles = new Map()
    async function login(profile, service, target, role) {
      const person = Object.values(people).find((p) => p.service === service)
      if (!person || target !== space)
        throw new UsageError('Use a PDS and the Space from practice.json.')
      if (profiles.has(profile)) throw new UsageError('This profile already exists.')
      // Refuses a role that only the owner of the Space can have, as the real sign-in does.
      targetSpace({ target, role }, person.did)
      const account = await signIn(person, role)
      // Some commands depend on what the sign-in was granted, as in the real CLI.
      const { scope } = profileTarget(space, role)
      const session = { profile, role, scope, space, identifier: person.did }
      profiles.set(profile, { account, session })
      return { identifier: person.did, space }
    }
    const { alice, bob, carol } = people
    await login('owner', alice.service, space, 'owner')
    await login('writer', bob.service, space, 'writer')
    await login('reader', carol.service, space, 'reader')
    await login('checker', alice.service, space, 'reader')
    async function run({ args, input, cwd }, only) {
      args = [...args]
      const flag = args.indexOf('--profile')
      const profile = flag === -1 ? (only ?? 'reader') : args.splice(flag, 2)[1]
      const [op, ...rest] = args
      const help = helpFor(args)
      if (help) return help
      if (only && profile !== only)
        throw new UsageError('Only the ' + only + ' profile is available here.')
      if (op === 'login') {
        if (only || rest.length !== 3)
          throw new UsageError('Use login PDS SPACE ROLE with a new --profile.')
        return login(profile, ...rest)
      }
      const signedIn = profiles.get(profile)
      if (!signedIn) throw new UsageError('Unknown profile. Use login first.')
      if (op === 'logout' && !rest.length) {
        // Also what a command without a profile means here.
        if (desks.some(([, own]) => own === profile))
          throw new UsageError(
            'The reader and checker folders need this sign-in, so it stays. Name another --profile.',
          )
        profiles.delete(profile)
        return { signedOut: profile }
      }
      const { account, session } = signedIn
      const result = await dispatch(args, account, session, {
        input: async () => {
          if (input === undefined) throw wantsInput
          return input
        },
        lenses: loadLenses,
        cwd,
        stateDir: join(dir, 'state', profile),
      })
      if (args.includes('--approve')) await settle()
      return result
    }
    const details = {
      space,
      // Where the DIDs of these people are resolved, for a service that checks a credential.
      plc,
      people: Object.fromEntries(
        Object.entries(people).map(([name, { did, service }]) => [
          name,
          { did, pds: service },
        ]),
      ),
      profiles: { owner: 'alice', writer: 'bob', reader: 'carol', checker: 'alice' },
    }
    writeFileSync(join(dir, 'practice.json'), JSON.stringify(details, null, 2) + '\n')
    writeFileSync(join(dir, 'log.jsonl'), '')
    // Callers wait for this file, so everything they need comes before it.
    for (const [each] of desks) each.open()
    ready(details)
    try {
      while (!stopped.aborted && !existsSync(join(dir, 'stop'))) {
        for (const [from, only] of desks)
          for (const request of from.take()) {
            const at = new Date().toISOString()
            let code = 0
            let found
            let reason
            let result
            const text = await run(request, only).then(
              (value) => {
                if (typeof value === 'string') return value
                result = returned(value)
                found = statusOf(value)
                return JSON.stringify(value)
              },
              (error) => {
                if (error === wantsInput) return wantsInput
                code = exitCode(error)
                reason = refused(error)
                return explain(error)
              },
            )
            if (text === wantsInput) {
              from.reply(request.name, { wants: 'input' })
              continue
            }
            const { args } = request
            appendFileSync(
              join(dir, 'log.jsonl'),
              JSON.stringify({ at, desk: only ?? 'owner', args, ok: !code, ...result }) +
                '\n',
            )
            from.reply(request.name, { code, text, ...(found && { found }), reason })
          }
        await sleep(20)
      }
    } finally {
      for (const [each] of desks) each.close()
    }
  }
  await withProject(serve, 'practice', { agrees: !newWriter })
}

if (import.meta.main) {
  const flag = '--new-writer'
  const newWriter = process.argv.includes(flag)
  const args = process.argv.slice(2).filter((arg) => arg !== flag)
  const [dir, minutes = '120', readers = dir] = args
  if (!dir || !/^[1-9]\d{0,3}$/.test(minutes)) {
    console.error(
      'Use node scripts/practice.mjs NEW_DIRECTORY [MINUTES] [NEW_DIRECTORY_FOR_READERS] [--new-writer]',
    )
    process.exit(1)
  }
  const stop = new AbortController()
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop.abort())
  setTimeout(() => stop.abort(), Number(minutes) * 60_000).unref()
  const lines = [
    'Practice Space ready for ' + minutes + ' minutes.',
    'Every role  ' + join(resolve(dir), 'droidspace'),
    'Reader only ' + join(resolve(readers), 'reader', 'droidspace'),
    'Checker     ' + join(resolve(readers), 'checker', 'droidspace'),
    'Addresses   ' + join(resolve(dir), 'practice.json'),
  ]
  if (newWriter)
    lines.push('New writer  Bob has to agree before sharing. See docs/build-an-app.md')
  const tell = () => console.log(lines.join('\n'))
  await practice(dir, stop.signal, tell, readers, { newWriter }).catch((error) => {
    console.error(explain(error))
    process.exitCode = 1
  })
}
