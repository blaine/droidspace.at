import test from 'node:test'
import assert from 'node:assert/strict'
import { cameLater, laterMessages, recall } from '../src/recall.mjs'
test('rank quotes and show both directions of evidence without claiming consensus', () => {
  const source = {
    id: '1',
    text: 'Dropped reconnect event',
    kind: 'observation',
    createdAt: '2026',
    revision: 'r1',
  }
  const decision = {
    id: '2',
    citationIds: ['1', null],
    text: 'Replay on reconnect',
    kind: 'decision',
    createdAt: '2025',
    revision: 'r2',
  }
  const result = recall([decision, source], 'Why did we reconnect?')
  assert.equal(result.matches[0].source.revision, 'r2')
  assert.equal(result.matches[0].related[0].source.id, '1')
  assert.equal(result.matches[1].related[0].relation, 'Cited by')
  assert.equal(recall([source], 'why?').total, 0)
  assert.equal(recall([source], 'banana').total, 0)
  assert.throws(() => recall([], 'X'.repeat(513)), RangeError)
  assert.throws(
    () => recall([], Array.from({ length: 33 }, (_, i) => 'w' + i).join(' ')),
    RangeError,
  )
})
test('a quotation that is cut says so in its words', () => {
  const row = (id, text, more) => ({
    ...{ id, text, kind: 'decision', createdAt: '2026', revision: 'r' + id, ...more },
  })
  const text =
    'Doors open at seven. ' + 'The ushers liked it. '.repeat(30) + 'It has ended.'
  const [match] = recall(
    [row('1', text), row('2', text, { citationIds: ['1'] })],
    'doors',
  ).matches
  for (const { quote } of [match.source, match.related[0].source]) {
    const [, words] = /^(.*)… \[cut off: open it before you rely on this\]$/.exec(quote)
    assert(text.startsWith(words + ' '))
  }
  const [late] = recall([row('1', 'Before. '.repeat(40) + 'Doors open.')], 'doors').matches
  assert.match(late.source.quote, /^\[cut off before this\] … Before\. .*Doors open\.$/)
  const [short] = recall([row('1', 'Doors open.')], 'doors').matches
  assert.equal(short.source.quote, 'Doors open.')
})
test('the walk through later messages ends, also in a loop, and says when it is not whole', () => {
  const make = (id, createdAt, after = [], total = after.length) => ({
    id,
    createdAt,
    ...(total && { followups: { total, items: after.map((id) => ({ id })) } }),
  })
  const walk = (...rows) => {
    const { after, last, more } = laterMessages(
      rows[0],
      new Map(rows.map((r) => [r.id, r])),
    )
    return [after.map((m) => m.id).join(), last?.id, more]
  }
  assert.deepEqual(walk(make('a', '1')), ['', undefined, false])
  assert.deepEqual(
    walk(make('a', '1', ['b', 'c']), make('b', '2', ['d']), make('c', '4'), make('d', '3')),
    ['b,c,d', 'c', false],
  )
  // Nothing ends here, so the latest one is the last word.
  assert.deepEqual(
    walk(make('a', '1', ['b']), make('b', '2', ['c']), make('c', '3', ['a'])),
    ['b,c', 'c', false],
  )
  assert.deepEqual(walk(make('a', '1', ['b'], 6), make('b', '2')), ['b', 'b', true])
  // A list from elsewhere can name a message that isn't here.
  assert.deepEqual(walk(make('a', '1', ['gone'])), ['', undefined, true])
  const chain = Array.from({ length: 80 }, (_, i) => make('m' + i, '1', ['m' + (i + 1)]))
  const [after, , more] = walk(...chain, make('m80', '1'))
  assert.deepEqual([after.split(',').length, more], [50, true])
})
test('a last word that is shown already hides no other', () => {
  const make = (id, createdAt, ...after) => ({
    ...{ id, createdAt },
    ...(after.length && {
      followups: { total: after.length, items: after.map((id) => ({ id })) },
    }),
  })
  const rows = [make('a', '1', 'b', 'c'), make('b', '2'), make('c', '4')]
  const index = new Map(rows.map((r) => [r.id, r]))
  const last = (...beside) => laterMessages(rows[0], index, new Set(beside)).last?.id
  assert.deepEqual([last(), last('c'), last('b', 'c')], ['c', 'b', undefined])
  assert.deepEqual(
    laterMessages(rows[0], index).ends.map((r) => r.id),
    ['c', 'b'],
  )
})
test('what came later names the messages that mention one, and what goes on beside them', () => {
  const place = (rkey) => ({ space: 's', repo: 'did:web:a', collection: 'message', rkey })
  const [home, other] = [place('home'), place('other')]
  const at = (day) => `2026-05-${String(day).padStart(2, '0')}T12:00:00.000Z`
  const say = (rkey, day, value) => ({
    ...place(rkey),
    value: {
      ...{ createdAt: at(day), thread: home, kind: 'exchange', speaker: 'user' },
      ...{ text: rkey, ...value },
    },
  })
  const cites = (...rkeys) => ({ citations: rkeys.map(place) })
  const rows = [
    { ...home, value: { title: 'Watering', createdAt: at(1) } },
    say('prompt', 2),
    // At the same time, like every exchange. The reply stands after its prompt.
    say('reply', 2, { speaker: 'assistant' }),
    say('changed', 5, { thread: other, kind: 'observation', ...cites('reply') }),
    say('back', 6, { thread: other, kind: 'decision', ...cites('changed') }),
    // An exchange says nothing about what it cites.
    say('exchange', 7, cites('reply')),
    say('last', 9),
    {
      ...place('git'),
      value: { thread: home, createdAt: at(10), oid: 'f', citations: [place('reply')] },
    },
  ]
  const key = ({ rkey }) => rkey
  const read = (cited, all = rows) => cameLater(all, [cited].flat().map(place), key)
  const names = (list) => list.map((row) => row.rkey)
  const { mentions, direct, next } = read('reply')
  assert.deepEqual(names(mentions), ['back', 'changed'])
  assert.equal(direct, 1)
  assert.deepEqual(names(next), ['exchange', 'last'])
  assert.deepEqual(names(read('prompt').next), ['reply', 'exchange', 'last'])
  const last = read('last')
  assert.deepEqual([last.mentions, last.direct, last.next], [[], 0, []])
  assert.equal(read('missing'), null)
  assert.equal(read('home'), null)
  // Several are taken in the order of the conversation. What follows the last one goes on,
  // and what stands before it is counted, except for a Git link.
  const several = read(['exchange', 'prompt'])
  assert.deepEqual(names(several.cited), ['prompt', 'exchange'])
  assert.deepEqual(names(several.next), ['last'])
  assert.deepEqual(names(several.skipped), ['reply'])
  assert.deepEqual(names(read('reply').skipped), ['prompt'])
  // A later message about any of them counts once, and a cited one isn't among them.
  const both = read(
    ['last', 'reply'],
    [...rows, say('about', 9, { kind: 'answer', ...cites('last', 'reply') })],
  )
  assert.deepEqual([names(both.mentions), both.direct], [['about', 'back', 'changed'], 2])
  assert.deepEqual(
    names(
      read(
        ['reply', 'about'],
        [...rows, say('about', 9, { kind: 'answer', ...cites('reply') })],
      ).mentions,
    ),
    ['back', 'changed'],
  )
  // The same order however they were read.
  const same = [say('x', 9), say('w', 9)]
  for (const twice of [same, same.toReversed()])
    assert.deepEqual(names(read(['x', 'w'], [...rows, ...twice]).cited), ['w', 'x'])
  // Only from one conversation, and only if each one is there.
  assert.equal(read(['reply', 'changed']), null)
  assert.equal(read(['reply', 'missing']), null)
  assert.equal(read([]), null)
  // However many there are, and also if they cite each other.
  const many = Array.from({ length: 80 }, (_, i) =>
    say('n' + i, 10, { kind: 'answer', ...cites('reply', 'n' + ((i + 1) % 80)) }),
  )
  assert.equal(read('reply', [...rows, ...many]).mentions.length, 82)
})
