import assert from 'node:assert/strict'
import test from 'node:test'
import { accountId, endings } from './ends.ts'

const [a, b] = ['a', 'b'].map((space) => accountId({ space, did: 'me' }))

test('an end counts for what began before it, and for nothing else', () => {
  const ends = endings()
  const before = ends.watch()
  ends.end([a])()
  assert.deepEqual([before(a), before(b)], ['gone', undefined])
  const after = ends.watch()
  assert.equal(after(a), undefined)
  ends.end([b], 'changed')()
  assert.deepEqual([before(b), after(b), after(a)], ['changed', 'changed', undefined])
})

test('what begins while it ends has ended too, also afterwards', () => {
  const ends = endings()
  const release = ends.end([a])
  const during = ends.watch()
  assert.deepEqual([ends.open(a), ends.open(b)], [false, true])
  release()
  assert.equal(ends.open(a), true)
  assert.deepEqual([during(a), during(b)], ['gone', undefined])
  assert.equal(ends.watch()(a), undefined)
})

test('two ends at the same time hold it until both are over', () => {
  const ends = endings()
  const [first, second] = [ends.end([a, a]), ends.end([a])]
  first()
  first()
  assert.equal(ends.open(a), false)
  second()
  assert.equal(ends.open(a), true)
  assert.equal(ends.count(a), 2)
})

test('without a name, everything ends', () => {
  const ends = endings()
  const before = ends.watch()
  const release = ends.end()
  assert.deepEqual([before(a), before(b), ends.open(a)], ['gone', 'gone', false])
  release()
  assert.deepEqual([before(a), ends.watch()(a), ends.open(b)], ['gone', undefined, true])
})

test('the first end says why, and one that failed says so instead', () => {
  const ends = endings()
  const before = ends.watch()
  const release = ends.end([a])
  ends.end([a], 'changed')()
  assert.equal(before(a), 'gone')
  release('changed')
  assert.equal(before(a), 'changed')
})

test('accounts of one Space are apart, and so is one account in two', () => {
  const ids = [
    ['a', 'me'],
    ['a', 'you'],
    ['b', 'me'],
  ].map(([space, did]) => accountId({ space, did }))
  assert.equal(new Set(ids).size, 3)
})
