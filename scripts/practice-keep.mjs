// Keep a practice Space running between commands, and stop it again.
import { spawn } from 'node:child_process'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'

const usage = `Use npm run practice:start -- NEW_DIRECTORY [--readers NEW_DIRECTORY]
      [--minutes N] [--new-writer | --linear APP_CHECKOUT --github APP_CHECKOUT [--crowd]]
or  npm run practice:stop -- DIRECTORY`
function fail(message) {
  console.error(message)
  process.exit(1)
}
const { values, positionals } = (() => {
  try {
    const text = { type: 'string' }
    const flag = { type: 'boolean' }
    const options = { readers: text, minutes: text, linear: text, github: text }
    return parseArgs({
      allowPositionals: true,
      options: { ...options, crowd: flag, 'new-writer': flag },
    })
  } catch {
    fail(usage)
  }
})()
const [op, folder] = positionals
const { readers, minutes = '1440', linear, github, crowd } = values
const newWriter = values['new-writer']
if (!folder || positionals.length !== 2 || !['start', 'stop'].includes(op)) fail(usage)
if (!linear !== !github || (crowd && !linear)) fail(usage)
// Bob shares the story, so Bob can't be new.
if (newWriter && linear) fail(usage)
const dir = resolve(folder)
const up = () => existsSync(join(dir, 'ready'))

async function stop() {
  writeFileSync(join(dir, 'stop'), '')
  for (let i = 0; up() && i < 600; i++) await sleep(100)
  return !up()
}
if (op === 'stop') {
  if (!up()) fail('No practice Space is running there.')
  if (!(await stop())) fail('It did not answer. Its process may have ended already.')
  console.log(
    'Stopped. Its accounts are gone. ' + dir + ' keeps the log until you delete it.',
  )
} else {
  const script = (name) => join(import.meta.dirname, name)
  // Never take a running Space, or its leftovers, for the new one.
  if (existsSync(dir) && readdirSync(dir).length) fail('Choose an empty or new directory.')
  const log = dir + '.log'
  mkdirSync(dirname(log), { recursive: true })
  const file = openSync(log, 'w', 0o600)
  const args = [script('practice.mjs'), dir, minutes, resolve(readers ?? dir)]
  if (newWriter) args.push('--new-writer')
  const child = spawn(process.execPath, args, {
    detached: true,
    stdio: ['ignore', file, file],
  })
  closeSync(file)
  child.unref()
  while (!up() && child.exitCode === null) await sleep(100)
  if (!up()) fail(readFileSync(log, 'utf8') || 'It did not start.')
  if (linear) {
    console.log('Adding the story' + (crowd ? ' and unrelated work' : '') + '…')
    const seed = [script('practice-seed.mjs'), dir, resolve(linear), resolve(github)]
    if (crowd) seed.push('--crowd')
    const seeding = spawn(process.execPath, seed, { stdio: 'inherit' })
    const code = await new Promise((done) => seeding.on('close', done))
    if (code) {
      await stop()
      fail('Could not add the story. The practice Space was stopped.')
    }
  }
  console.log(readFileSync(log, 'utf8') + 'Stop it with npm run practice:stop -- ' + dir)
}
