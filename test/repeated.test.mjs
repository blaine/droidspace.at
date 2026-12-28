// Whether one text repeats another. It compares words and shows none.
import test from 'node:test'
import assert from 'node:assert/strict'
import { repeats } from '../src/repeated.mjs'

const answer = 'The breaker trips first, and then the turbine stops.'

test('five words in a row are a repetition, however they are set', () => {
  const found = repeats([answer])
  for (const text of [
    answer,
    'Ada wrote: “the breaker trips FIRST, and then” it stops',
    '> The **breaker**\n> trips first — and\tthen we wait.',
  ])
    assert.equal(found([text]), true, text)
  for (const text of [
    'The breaker trips first.',
    'First the turbine stops, and then the breaker trips.',
    'The breaker. Trips. Later on, first and then.',
    '',
  ])
    assert.equal(found([text]), false, text)
  // Each text stands alone. Two that are side by side say nothing together.
  assert.equal(found(['The breaker trips first,', 'and then it is quiet.']), false)
})
test('a short text counts if it is repeated whole', () => {
  const found = repeats(['Call Ada tomorrow!'])
  assert.equal(found(['Please call Ada tomorrow, or on Monday.']), true)
  assert.equal(found(['Please call Ada.']), false)
})
test('IDs, dates and addresses are one word each, so they are no repetition', () => {
  const row = ['cdfe2717-157c-4fea-a07e-00b2e85db9c1', '2026-01-02T03:04:05.678Z']
  const own = [...row, 'https://tracker.example.org/a/b/c/d/7', answer]
  assert.equal(repeats(own)(own.slice(0, 3)), false)
})
test('a language without spaces has words too', () => {
  const found = repeats(['夜になると風車が止まる理由を調べています。'])
  assert.equal(found(['返信:夜になると風車が止まる理由を調べています。了解。']), true)
  assert.equal(found(['風車は動いています。']), false)
})
test('too little to compare is not an answer', () => {
  for (const texts of [[], ['Yes.'], ['DRO-1', 'In progress'], ['   ']])
    assert.equal(repeats(texts), undefined)
})
