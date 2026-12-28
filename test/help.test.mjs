// Every command explains itself with --help, before it looks for a profile or a Space.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { writeActions } from '../src/collaboration.mjs'
import { connectors, helpFor, manual } from '../src/dispatch.mjs'
import { linkActions } from '../src/links.mjs'
import { isRefusal } from '../src/refusal.mjs'

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
// The commands that the manual lists, and those that the code compares with.
const [, ...sections] = manual.split('\n\n')
const listed = [...sections.join('\n').matchAll(/^  ([a-z][a-z-]*)(?= |$)/gm)].map(
  ([, op]) => op,
)
const coded = ['bin/droidspace.mjs', 'src/dispatch.mjs', 'src/commands.mjs'].flatMap(
  (file) => [...read(file).matchAll(/\bop === '([a-z-]+)'/g)].map(([, op]) => op),
)
const all = new Set([...listed, ...coded, ...writeActions, ...linkActions])
for (const op of [...Object.keys(connectors), 'help']) all.delete(op)

test('--help gives help for every command, and only for that one', () => {
  assert(all.size > 35, [...all].join())
  for (const op of [...all, ...Object.keys(connectors)]) {
    const text = helpFor([op, '--help'])
    assert(text && text !== manual, op)
    assert.match(text, new RegExp(`^  ${op}(?= |$)|\\b${op} `, 'm'), op)
    assert(text.split('\n').length <= 25, op)
    assert.equal(helpFor([op, '-h']), text)
    assert.equal(helpFor(['help', op]), text)
    // Also after other arguments, so that nothing is sent by mistake.
    if (!['search', 'evidence', 'recall', 'prior'].includes(op))
      assert.equal(helpFor([op, 'ONE', '--approve', 'DIGEST', '--help']), text)
    assert.equal(helpFor([op, 'ONE']), undefined)
  }
  // The words of a search can be about an option.
  assert.equal(helpFor(['search', 'what', 'is', '--help']), undefined)
  assert.match(helpFor(['quote', '--help']), /up to 20 citations/)
  assert.doesNotMatch(helpFor(['quote', '--help']), /check-draft|^  memory/m)
  // The search of everything comes before the one of messages.
  assert.match(helpFor(['search', '--help']), /everything here[^]*--messages/)
  assert.match(helpFor(['ask', '--help']), /question from stdin[^]*--approve DIGEST/)
  for (const args of [[], ['help'], ['--help'], ['-h'], ['help', '--help']])
    assert.equal(helpFor(args), manual)
  // One line, so that a program gets it as the reason, too.
  const unknown = 'There is no command "decisions". Run droidspace help for a list of all.'
  for (const args of [
    ['decisions', '--help'],
    ['help', 'decisions'],
    ['decisions', 'ONE', '--help'],
  ])
    assert.throws(
      () => helpFor(args),
      (error) => isRefusal(error) && error.message === unknown,
    )
  assert.throws(() => helpFor(['help', 'constructor']), /no command "constructor"/)
  // Without a request for help, the command itself says what is wrong.
  assert.equal(helpFor(['decisions']), undefined)
})
test('open has a line of its own, and says what it takes', () => {
  assert.match(helpFor(['open', '--help']), /^  open CITATION\|ID.*quote.*memory/m)
  assert.equal(helpFor(['help', 'open']), helpFor(['open', '--help']))
  assert.equal(helpFor(['open', 'dsc1_' + 'a'.repeat(64)]), undefined)
})
test('the command prints it without a profile', () => {
  for (const args of [
    ['decision', '--help'],
    ['login', '--help'],
    ['apps', 'offer', '--help'],
    ['help', 'decision'],
  ]) {
    const command = fileURLToPath(new URL('../bin/droidspace.mjs', import.meta.url))
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [command, ...args, '--profile', 'nobody-has-this'],
      { encoding: 'utf8', input: '' },
    )
    assert.deepEqual([status, stderr, stdout], [0, '', helpFor(args) + '\n'])
  }
})
test('help for a decision says that its text comes from stdin and needs a citation', () => {
  for (const op of ['decision', 'alternative']) {
    const text = helpFor([op, '--help']).replace(/\s+/g, ' ')
    assert.match(text, /--new TITLE/)
    assert.match(text, /from stdin/)
    assert.match(text, /at least one citation.*droidspace search WORDS/)
    assert.match(text, /--approve DIGEST/)
  }
  // Also where an agent first meets the command.
  const [first] = manual.split('\nCommands\n')
  const [, about] = /decision --new TITLE([^]*)/.exec(first)
  assert.match(about.replace(/\s+/g, ' '), /text comes from stdin and has to cite .* dsc1_/)
})
