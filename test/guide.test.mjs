// Types docs/build-an-app.md from top to bottom, as someone new would, in a practice Space.
// The commands come from the page itself. What the page asks a person to do between
// them is done here: read a preview, set a variable, edit a task.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const page = readFileSync(join(root, 'docs/build-an-app.md'), 'utf8')
const section = (title) => {
  const [, text] = page.split('\n## ' + title + '\n')
  assert(text, 'the guide has no section ' + title)
  return text.split('\n## ')[0]
}
const typed = (title) =>
  [...section(title).matchAll(/^```sh\n(.*?)^```$/gms)].flatMap(([, block]) =>
    block.trim().split('\n'),
  )
// The checkout has its packages, and new-app.test.mjs runs the tests of a new app.
const elsewhere = ['npm ci', 'npm test']

test('the guide works as written, from an empty folder to a cited record', async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'guide-'))
  // The app keeps its progress in the home folder, and npm reads its settings there. Settings
  // of an npm that runs this test would win, and so would a command that somebody chose.
  const env = { ...process.env, HOME: base }
  for (const name of Object.keys(env))
    if (/^(NODE_TEST_CONTEXT$|npm_|DROIDSPACE_)/.test(name)) delete env[name]
  writeFileSync(join(base, '.npmrc'), 'update-notifier=false\n')
  // What a person sets without `export`. Only the shell sees it, and no program that it starts.
  const set = {}
  let cwd = root
  const shell = (line) =>
    new Promise((done) => {
      const own = Object.entries(set).map(
        ([name, value]) => `${name}='${value.replaceAll("'", "'\\''")}'\n`,
      )
      const child = spawn('bash', ['-uc', own.join('') + line], { cwd, env })
      let out = ''
      let err = ''
      child.stdout.setEncoding('utf8').on('data', (d) => (out += d))
      child.stderr.setEncoding('utf8').on('data', (d) => (err += d))
      child.stdin.end()
      child.on('close', (code) => done({ code, out, err }))
    })
  const space = join(base, 'practice')
  t.after(async () => {
    cwd = root
    if (existsSync(join(space, 'ready'))) await shell(`npm run practice:stop -- '${space}'`)
    rmSync(base, { recursive: true, force: true })
  })
  // Runs one line of the page and gives what it printed.
  async function type(line) {
    line = line.replaceAll('/tmp/', base + '/')
    // An interrupted test run must not leave a Space for a day.
    if (line.startsWith('npm run practice:start')) line += ' --minutes 10'
    const [, folder] = line.match(/^cd (\S+)$/) ?? []
    if (folder) return void (cwd = folder)
    const [, shared, name, value] = line.match(/^(export )?([A-Z_]+)=(.*)$/) ?? []
    const { code, out, err } = await shell(name ? `printf %s ${value}` : line)
    assert.equal(code, 0, line + '\n' + err + out)
    if (name) return void ((shared ? env : set)[name] = out)
    // An approval counts once, so that a preview without one can't use the last.
    if (line.includes('$APPROVAL')) delete set.APPROVAL
    if (!out.startsWith('{')) return out
    const answer = JSON.parse(out)
    if (answer.approval) set.APPROVAL = answer.approval
    return answer
  }
  const follow = async (title, between = async () => {}) => {
    const answers = []
    for (const line of typed(title)) {
      if (elsewhere.includes(line)) continue
      const answer = await type(line)
      answers.push(answer)
      await between(line, answer)
    }
    return answers.filter(Boolean)
  }
  function edit(changes) {
    const file = join(cwd, 'tasks.json')
    const tasks = JSON.parse(readFileSync(file, 'utf8'))
    const task = tasks.items.find((item) => item.id === 'task-1')
    Object.assign(task, changes)
    writeFileSync(file, JSON.stringify(tasks, null, 2))
  }

  await follow('1. Create the app', (line) => {
    if (line.startsWith('cp '))
      edit({ title: 'Prune the quince', text: 'Two quinces lean on the shed.' })
  })

  const signIns = await follow('2. Sign in')
  const [preview, agreed, out] = signIns.slice(-3)
  // The page says that Bob is new, so there has to be something to approve.
  assert.deepEqual([preview.preview, preview.items], [true, 0])
  assert(preview.text)
  assert.deepEqual([agreed.status, agreed.created], ['agreed', true])
  assert.deepEqual(out, { signedOut: 'agree' })

  await follow('3. Offer and install it', (line, answer) => {
    if (answer.ref) Object.assign(set, { WRITER: answer.ref.repo, KEY: answer.ref.rkey })
    if (!answer.installations) return
    const [{ cid, limit }] = answer.installations
    set.INSTALLATION = cid
    assert(limit, 'the page says that the preset has one')
  })

  let synced = 0
  const answers = await follow('4. Share and cite your record', (line, answer) => {
    if (line.endsWith(' sync') && !synced++) set.WORDS = 'quinces lean'
    if (answer.outcome) {
      assert.equal(answer.outcome, 'match')
      set.CITATION = answer.matches[0].citation
      set.RESOURCE = answer.matches[0].id
    }
    if (line.includes(' quote ') && synced === 1)
      edit({ text: 'The quinces are pruned.', updatedAt: '2026-06-01T09:00:00Z' })
  })
  assert.equal(synced, 2)
  const quotes = answers.filter((answer) => answer.passage)
  assert.deepEqual(
    quotes.map((quote) => [quote.passage.text, quote.resource.observation.status]),
    [
      ['Two quinces lean on the shed.', 'only'],
      ['Two quinces lean on the shed.', 'superseded'],
    ],
  )

  cwd = root
  await follow('Clean up')
  assert(!existsSync(join(space, 'ready')))
})
