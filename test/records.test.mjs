import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cidForLex } from '@atproto/lex'
import { collections, readProject } from '../src/wire.mjs'
import { reconstruct } from '../src/model.mjs'

test('the Lex CLI builds the complete project including pinned edges', (t) => {
  const out = mkdtempSync(join(tmpdir(), 'droidspace-lex-'))
  t.after(() => rmSync(out, { recursive: true, force: true }))
  execFileSync('node_modules/.bin/lex', ['build', '--lexicons', 'src', '--out', out], {
    cwd: new URL('../', import.meta.url),
  })
  for (const collection of collections.slice(1)) {
    const text = readFileSync(
      join(out, collection.replaceAll('.', '/') + '.defs.ts'),
      'utf8',
    )
    assert.match(text, /PinnedRef/)
  }
})

const [threads, messages] = collections
const repo = 'did:web:alice.example.org'
const space = 'at:space/' + repo + '/at.droidspace.project/demo'
const thread = { space, repo, collection: threads, rkey: 't' }
const question = { space, repo, collection: messages, rkey: 'q' }
const createdAt = '2026-01-01T00:00:00.000Z'
const text = {
  $type: messages,
  thread,
  createdAt,
  speaker: 'user',
  kind: 'question',
  text: 'Why?',
}
const row = (ref, value) => ({
  repo: ref.repo,
  collection: ref.collection,
  rkey: ref.rkey,
  value,
})
const title = row(thread, { $type: threads, createdAt, title: 'Demo' })
const q = row(question, text)
const answer = row(
  { ...question, repo: 'did:web:bob.example.org', rkey: 'a' },
  {
    ...text,
    kind: 'answer',
    speaker: 'assistant',
    text: 'Evidence.',
    replyTo: question,
  },
)

test('reconstruction preserves writers, isolates Spaces and rejects conflicting replays', () => {
  const read = (records) => reconstruct({ space, records })
  const input = [title, q, answer]
  assert.deepEqual(read([answer, q, title, q]), read(input))
  assert.equal(read([answer, title]).gaps[0].field, 'replyTo')
  assert.throws(
    () => read([...input, row(question, { ...text, text: 'Changed' })]),
    /Conflicting/,
  )
  assert.throws(
    () => read([row(question, { ...text, thread: { ...thread, space: space + '2' } })]),
    /scope/,
  )
  assert.throws(() => read([row(question, { ...text, replyTo: question })]), /cycle/)
})

test('the reader refuses to attribute an edited parent to an earlier answer', async () => {
  const cid = (await cidForLex(text)).toString()
  const pinned = { ...answer, value: { ...answer.value, replyTo: { ...question, cid } } }
  const read = async (rows) => {
    const items = await Promise.all(
      rows.map(async (row) => ({
        ...row,
        valid: true,
        record: row.value,
        cid: await cidForLex(row.value),
      })),
    )
    return readProject({ authorize: async () => {}, uri: space, allRecords: () => items })
  }
  assert.equal((await read([title, q, pinned])).gaps.length, 0)
  assert.equal((await read([title, pinned])).gaps.length, 1)
  const edited = row(question, { ...text, text: 'Changed' })
  for (const [parent, reply] of [
    [q, answer],
    [edited, pinned],
  ]) {
    const { excluded, snapshot } = await read([title, parent, reply])
    const { repo, collection, rkey } = reply
    assert.deepEqual(excluded, [{ repo, collection, rkey, reason: 'revision' }])
    assert.equal(snapshot.records.length, 2)
  }
})
