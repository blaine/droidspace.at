import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { dispatch, exitCode, refused, statusOf } from '../src/dispatch.mjs'
import { checkDraft } from '../src/draft.mjs'
import { KeyFound, likelySecrets, refuseKeys, refuseSecrets } from '../src/secrets.mjs'
import { walkthrough } from '../scripts/demo-trail.mjs'

// Every secret here is fake and assembled at runtime, so neither this file
// nor its history contains a string that a push scanner would recognise.
const letters = (n) => 'aB3dE5gH7jK9mN1pQ2sT4vW6yZ8bC0fL'.repeat(3).slice(0, n)
const github = 'gh' + 'p_' + letters(36)
const samples = {
  'a key or token in a known format': [github, 'npm' + '_' + letters(36).toLowerCase()],
  'a private key': [['-----BEGIN', 'PRIVATE KEY-----'].join(' ') + '\nMIIE' + letters(60)],
  'a password or token in a link': [
    'https://ana:' + letters(12) + '@db.example.org/garden',
    'https://example.org/hook?token=' + letters(12),
  ],
  'a sign-in for a request': ['Authorization: Bearer ' + letters(30)],
  'a value after a word such as password or token': [
    'The database password is ' + letters(10) + '.',
    'GARDEN_TOKEN=' + letters(24),
  ],
  'an app password': [['ab2d', 'efgh', 'ijkl', 'mnop'].join('-')],
}
const secrets = Object.values(samples).flat()

test('says what kind of secret is on which line, and never repeats it', () => {
  for (const [what, texts] of Object.entries(samples))
    for (const secret of texts) {
      const text = 'We looked at the pump.\n\nThen: ' + secret + '\n\nIt works.'
      const found = likelySecrets(text)
      assert.deepEqual([found.length, found[0]?.line, found[0]?.what], [1, 3, what], secret)
      assert.throws(
        () => refuseSecrets({ 'the text': text }),
        ({ message }) => {
          assert.ok(message.includes('line 3 of the text has ' + what), message)
          assert.match(message, /^Nothing was shared.*Take it out.*[Pp]review again/)
          for (const part of secret.split(/[\s=:@/?]+/).filter((s) => s.length > 9))
            if (
              !/^(?:Authorization|GARDEN_TOKEN|example\.org|db\.example\.org)$/.test(part)
            )
              assert.ok(!message.includes(part), message)
          return true
        },
      )
    }
})

test('names the first few places, and counts the rest', () => {
  const many = Array(8).fill(github).join('\n')
  assert.throws(
    () => refuseSecrets({ title: github, prompt: 'Fine.', reply: many }),
    /line 1 of title has .*line 1 of reply has .*line 4 of reply has .*and 4 more/,
  )
  // The same line counts once for each kind.
  assert.equal(likelySecrets(github + ' and ' + github).length, 1)
})

test('the advice in the refusal passes', () => {
  let message
  try {
    refuseSecrets({ 'the text': 'The access token: ' + letters(24) })
  } catch (error) {
    message = error.message
  }
  assert.match(message, /\[GitHub token\]/)
  assert.deepEqual(likelySecrets(message), [])
  for (const text of [
    'The password is [database password].',
    'GARDEN_TOKEN=[GitHub token]',
    'Use $GARDEN_TOKEN or <token>.',
  ])
    assert.deepEqual(likelySecrets(text), [], text)
  // Only a guess from the words before it can be about something harmless.
  assert.match(message, /commit/)
  assert.throws(
    () => refuseSecrets({ 'the text': github }),
    (error) => !/commit/.test(error.message),
  )
})

const hex = (n) => randomBytes(n / 2).toString('hex')
const base32 = (n) =>
  [...randomBytes(n)].map((b) => 'abcdefghijklmnopqrstuvwxyz234567'[b % 32]).join('')
// What our own commands print, and what people paste from them.
const identifiers = {
  citation: () => 'dsc1_' + hex(64),
  account: () => 'did:plc:' + base32(24),
  cid: () => 'bafyrei' + base32(52),
  record: () => 'review_' + hex(64),
  turn: () => 'group_' + hex(32) + ':' + '42'.padStart(16, '0') + ':q',
  space: () => 'at:space/did:plc:' + base32(24) + '/at.droidspace.project/garden',
  advisory: () =>
    'GHSA-' +
    ['mrhx', 'c7xc', 'm3w5']
      .map((s) => s.replace(/\d/, () => 2 + (hex(2) % 8 || 0)))
      .join('-'),
}
const hashes = {
  commit: () => hex(40),
  short: () => hex(8),
  digest: () => hex(64),
  uuid: () => randomUUID(),
}

test('citations, accounts, record keys and advisories are no secrets, whatever is before them', () => {
  for (const [kind, make] of Object.entries(identifiers))
    for (const frame of [
      ...[
        'X',
        'Done [X].',
        '- X',
        '`X`',
        '| X | yes |',
        '"id":"X"',
        'See X and X, then X.',
      ],
      ...['token: X', 'The token X', 'secret: X', 'credentials X', 'cookie: `X`'],
      ...['The password check came in X.', 'https://example.org/?key=X'],
      '[X](https://github.com/advisories/X)',
    ])
      for (let i = 0; i < 20; i++) {
        // Nobody passes a whole Space as the key of a link.
        if (kind === 'space' && frame.includes('?key=')) continue
        const text = frame.replace(/X/g, make)
        assert.deepEqual(likelySecrets(text), [], kind + ': ' + text)
      }
})

test('commit hashes, digests and UUIDs pass, unless the words call them a secret', () => {
  for (const [kind, make] of Object.entries(hashes))
    for (const frame of [
      ...[
        'X',
        'Done in X.',
        'commit X',
        'approval: X',
        '--approve X',
        'key: X',
        'digest=X',
      ],
      ...[
        'The secret filter in X refuses it.',
        'The password check came in X.',
        'token fix (X)',
      ],
      'https://example.org/c/X',
    ])
      for (let i = 0; i < 20; i++) {
        const text = frame.replace(/X/g, make)
        assert.deepEqual(likelySecrets(text), [], kind + ': ' + text)
      }
  // Many real tokens look the same, so this one stays.
  assert.equal(likelySecrets('token: ' + hex(40)).length, 1)
})

test('a secret beside a citation is still found', () => {
  const [citation, account] = [identifiers.citation(), identifiers.account()]
  for (const secret of secrets)
    for (const text of [
      citation + ' ' + secret,
      secret + ' [' + citation + ']',
      account + '\n' + secret + '\n' + account,
    ])
      assert.equal(likelySecrets(text).length, 1, text)
})

test('every way to share from the command line refuses a likely secret', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'secrets-'))
  try {
    await walkthrough(async ({ lab, network }) => {
      const { space, people, signIn } = lab
      const as = async (person) => {
        const account = await signIn(person, 'writer')
        const session = { role: 'writer', space, identifier: account.did, profile: 'test' }
        return (args, text) =>
          dispatch(args, account, session, {
            input: async () => text,
            lenses: async () => [],
            stateDir: cwd,
            cwd,
          })
      }
      const run = await as(people.alice)
      const threads = await run(['threads'])
      const count = async () => (await run(['doctor'])).threads
      const before = await count()
      const thread = threads.items[0].id
      const [hit] = (await run(['search', 'keep listening for later changes'])).matches
      const proof = hit.messageId
      const cited = 'We keep it [' + hit.citation + '].'
      const bob = people.bob.did
      const exchange = (parts) =>
        JSON.stringify({ title: 'Pump', prompt: 'Why?', reply: 'Air.', ...parts })
      const texts = [
        [['ask', thread, bob, proof], cited],
        [['decision', thread], cited],
        [['decision', '--new', 'Pump'], cited],
        [['alternative', thread], cited],
        [['observation', thread, proof], cited],
        [['handoff', thread], cited],
        [['handoff', '--new', 'Pump'], cited],
      ]
      const no = async (args, text, place) => {
        const approval = ['--approve', 'a'.repeat(64)]
        // At the approval too, whatever was approved.
        for (const rest of [[], approval])
          await assert.rejects(run([...args, ...rest], text), (error) => {
            assert.match(error.message, /^Nothing was shared/, args.join(' '))
            assert.ok(error.message.includes(place), error.message)
            assert.ok(!error.message.includes(github))
            assert.equal(exitCode(error), 2)
            assert.equal(refused(error).refused, error.message)
            return true
          })
      }
      for (const [args, text] of texts) {
        await no(args, text + '\n' + github, 'line 2 of the text')
        assert.equal((await run(args, text)).preview, true, args.join(' '))
      }
      // The title is shared too.
      for (const kind of ['decision', 'alternative', 'handoff'])
        await no([kind, '--new', github], cited, 'line 1 of the title')
      const share = ['share', 'pump', 'one']
      for (const part of ['title', 'prompt', 'reply'])
        await no(share, exchange({ [part]: github }), 'line 1 of ' + part)
      assert.equal((await run(share, exchange({}))).preview, true)
      assert.equal(await count(), before)

      // Somebody who gets a question answers it the same way.
      const ask = ['ask', thread, bob]
      const { approval } = await run(ask, 'Which one?')
      const question = await run([...ask, '--approve', approval], 'Which one?')
      const answers = await as(people.bob)
      await assert.rejects(answers(['reply', question.id], github), /line 1 of the text/)
      assert.equal((await answers(['reply', question.id], 'The old one.')).preview, true)

      const draft = await run(['check-draft'], cited + '\n' + github)
      assert.equal(draft.outcome, 'problems')
      assert.equal(statusOf(draft), 2)
      assert.ok(!JSON.stringify(draft).includes(github))
    })
  } finally {
    rmSync(cwd, { recursive: true })
  }
})

test('a check of a draft names likely secrets with their lines, and says that it misses some', () => {
  const { outcome, problems, about } = checkDraft('Fine.\n' + github, new Map())
  assert.equal(outcome, 'problems')
  assert.deepEqual(
    problems.map(({ problem, line }) => [problem, line]),
    [['possible-secret', 2]],
  )
  assert.match(problems[0].about, /known format.*Take it out/)
  assert.match(about, /misses some/)
  assert.equal(checkDraft('Fine.', new Map()).outcome, 'nothing-to-check')
  // This one stays wrong while a part of the Space can't be read.
  assert.equal(statusOf(checkDraft(github, new Map(), 3)), 2)
})

// What is copied from another service. Nobody can word it differently for this check.
const base64 = (n) => randomBytes(n).toString('base64')
const [begin, end] = ['BEGIN', 'END'].map((s) => '-----' + s + ' PRIVATE KEY-----')
const pem = [begin, base64(48), base64(48), end].join('\n')
const complete = {
  'a key or token in a known format': [
    github,
    'AK' + 'IA' + 'Q3EGR7ZKWT5NHY2V',
    'AK' + 'IA' + 'QXEGRKZKWTLNHYBV',
    'xox' + 'b-123456789012-1234567890123-' + letters(24),
    'https://hooks.slack.com/serv' + 'ices/T02AB3CD4/B05EF6GH7/' + letters(24),
  ],
  'a private key': [pem, pem.replaceAll('\n', '\\n'), begin + '\n' + base64(48)],
}

test('a copied record with a complete key is refused, with its place and without its words', () => {
  for (const [what, keys] of Object.entries(complete))
    for (const key of keys) {
      const record = {
        $type: 'org.example.pull',
        title: 'Ferry stop missing',
        comments: [{ body: 'Fine.' }, { body: 'It fails.\n\nWith ' + key, votes: 2 }],
      }
      assert.throws(
        () => refuseKeys(record),
        (error) => {
          assert.ok(error instanceof KeyFound && exitCode(error) === 2)
          assert.ok(
            error.message.includes('line 3 of comments[1].body has ' + what),
            error.message,
          )
          assert.match(error.message, /^Nothing was shared.*where it comes from/)
          for (const part of key.split(/[\s/]+/).filter((s) => s.length > 9))
            if (!part.startsWith('hooks.')) assert.ok(!error.message.includes(part))
          return true
        },
      )
    }
  // The name of a field can come from somebody else as well.
  assert.throws(
    () => refuseKeys({ [github]: github }),
    ({ message }) => !message.includes(github) && /line 1 of a field/.test(message),
  )
})

test('a copied record passes with hashes, placeholders and talk about keys', () => {
  const texts = [
    ...Object.values(hashes).map((make) => 'token: ' + make()),
    '"integrity": "sha512-' + base64(64) + '"',
    'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI' + base64(32) + ' ana@garden',
    ['-----BEGIN PUBLIC KEY-----', base64(48), '-----END PUBLIC KEY-----'].join('\n'),
    'The password is hunter22x, see https://ana:' + letters(12) + '@db.example.org.',
    'It has to start with ' + begin + ' or it fails. Fixed in ' + hex(40) + '.',
    begin + '\n...\n' + end,
    'xox' + 'b-your-bot-token',
    'xox' + 'b-my-garden-bot-token-goes-here',
    'https://hooks.slack.com/serv' + 'ices/T00000000/B00000000/' + 'X'.repeat(24),
    'sk' + '-ant-api03-your-key-here',
    'gl' + 'pat-your_token_here_12345',
    'gh' + 'p_abc123... and ' + 'gh' + 'p_' + 'x'.repeat(36),
    'known as ' + 'sk' + '-1234567890, class sk-circle12, sk-' + 'folding-cube-container-1',
    'AK' + 'IAIOSFODNN7EXAMPLE',
  ]
  for (const body of texts)
    assert.doesNotThrow(() => refuseKeys({ title: body, comments: [{ body }] }), body)
  assert.doesNotThrow(() => refuseKeys({ n: 1, no: null, yes: true, list: [] }))
})
