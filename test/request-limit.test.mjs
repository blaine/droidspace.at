// A server that got too many requests answers with status 429. That says nothing about
// the request or the account's access, and waiting is all it takes.
import test from 'node:test'
import { isSilent, roomIn } from '../src/limit.mjs'
import assert from 'node:assert/strict'
import { exitCode, explain } from '../src/dispatch.mjs'
import { afterWrite, UsageError } from '../src/refusal.mjs'
import { failed } from '../src/agent-text.mjs'
import { XrpcResponseError } from '@atproto/lex-client'
import {
  FetchRequestError,
  FetchResponseError,
  fetchJsonProcessor,
} from '@atproto-labs/fetch'

const answer = (status, headers = {}) =>
  new XrpcResponseError(
    { nsid: 'com.atproto.space.getRepo' },
    new Response(null, { status, headers }),
    {
      encoding: 'application/json',
      body: { error: 'RateLimitExceeded', message: 'secret' },
    },
  )
const wait = (seconds) => explain(answer(429, { 'retry-after': seconds }))

test('a command that ran into the limit of a server says so, and for how long', () => {
  assert.match(wait('200'), /too many requests.* about 4 minutes/s)
  assert.match(wait('1'), /about 1 minute\b/)
  assert.match(wait('3600'), /about 60 minutes/)
  assert.match(wait('40000'), /about 12 hours/)
  assert.match(wait('200'), /same network address/)
  // Our apps read the time from these words, and stop their run for that long.
  assert.match(wait('200'), /\bWait about 4 minutes, then repeat this\./)
  assert.doesNotMatch(wait('200'), /secret|Check arguments/)
  // An app can stop its run then, and not try every other item.
  assert.equal(exitCode(answer(429)), 5)
  assert.equal(exitCode(Error('Refresh failed', { cause: answer(429) })), 5)
  assert.equal(exitCode(answer(503)), 1)
})

test('a limit after a write does not pass for one before it', async () => {
  const error = await afterWrite(async () => {
    throw answer(429, { 'retry-after': '60' })
  }).catch((e) => e)
  assert.equal(exitCode(error), 1)
  assert.match(explain(error), /may already be written.*about 1 minute\b/)
  assert.match(wait('60'), /Nothing was written.*about 1 minute\b/)
})

test('without a usable time it gives none', () => {
  for (const time of [undefined, 'soon', '-5', '0', '1e9', '99999999', '12.5', ''])
    assert.match(wait(time ?? 'x'), /Wait a few minutes/, String(time))
  assert.match(explain(answer(429)), /Wait a few minutes/)
})

test('the limit is found behind the error of a library, and nothing else is taken for it', () => {
  const wrapped = Error('Could not refresh', {
    cause: answer(429, { 'retry-after': '60' }),
  })
  assert.match(explain(wrapped), /about 1 minute\b/)
  const several = new AggregateError([Error('one'), wrapped])
  assert.match(explain(several), /too many requests/)
  const loop = Error('loop')
  loop.cause = loop
  for (const other of [loop, Error('429'), answer(500), answer(403)])
    assert.match(explain(other), /^Request failed/)
})

test('the limit is found in what the sign-in libraries throw', async () => {
  const headers = { 'retry-after': '60' }
  const page = (type) =>
    new Response(type && 'Slow down', {
      status: 429,
      headers: { ...headers, ...(type && { 'content-type': type }) },
    })
  // They name the status in another way. For an answer that isn't JSON, such as one by
  // a proxy, they even give a status of their own.
  const thrown = [await FetchResponseError.from(page('text/plain'))]
  for (const type of ['text/plain', 'text/html', 'application/json', ''])
    thrown.push(await fetchJsonProcessor()(page(type)).catch((e) => e))
  assert.deepEqual(
    thrown.map((e) => e.statusCode),
    [429, 502, 502, 502, 502],
  )
  for (const error of thrown) {
    const behind = Error('Failed to resolve', { cause: error })
    assert.match(explain(behind), /too many requests.*about 1 minute\b/)
    assert.equal(exitCode(behind), 5)
  }
  const down = await FetchResponseError.from(new Response(null, { status: 502 }))
  assert.equal(exitCode(down), 1)
})

test('an agent is told to answer now, not to wait, or that something is broken', () => {
  const told = failed('evidence', answer(429, { 'retry-after': '120' }), true)
  assert.match(told, /^The Space can't be reached\. .*too many requests.*about 2 minutes/s)
  assert.doesNotMatch(told, /profile files|network access/)
  // A model took “Wait” as an order, and its answer said only that.
  // Another slept although it read that the call can work later, and to answer now after that.
  assert.match(told, /for now\. Don't wait for it\. Tell whoever asked now that the shared/)
  assert.match(told, /They can ask again in about 2 minutes\./)
  assert.doesNotMatch(told, /Wait /)
})

test('how much a server still allows is taken only if it makes sense', () => {
  const now = Date.now()
  const at = (seconds) => String(Math.floor(now / 1000) + seconds)
  const headers = (limit, remaining, reset) =>
    new Headers({
      'ratelimit-limit': limit,
      'ratelimit-remaining': remaining,
      'ratelimit-reset': reset,
    })
  const read = (...args) => roomIn(headers(...args), now)
  assert.deepEqual(read('5000', '4800', at(3600)), {
    ...{ limit: 5000, remaining: 4800, resetIn: 3600 },
  })
  assert.equal(read('35000', '0', at(86400)).remaining, 0)
  // Without a time that makes sense, the numbers still count.
  for (const reset of ['', 'soon', at(-5), at(864000)])
    assert.deepEqual(read('5000', '7', reset), {
      ...{ limit: 5000, remaining: 7, resetIn: undefined },
    })
  for (const [limit, remaining] of [
    ['', ''],
    ['x', '1'],
    ['5000', '-1'],
    ['0', '0'],
  ])
    assert.equal(read(limit, remaining, at(60)), undefined)
  assert.equal(roomIn(undefined), undefined)
  assert.equal(roomIn(new Headers()), undefined)
})

test('a server is silent if it doesn’t answer or has a fault of its own', () => {
  const coded = (code) => Object.assign(Error('x'), { code })
  // What `fetch` throws. The sign-in library looks for exactly this.
  const inside = (cause) => new TypeError('fetch failed', { cause })
  for (const error of [
    new DOMException('x', 'TimeoutError'),
    inside(coded('ECONNREFUSED')),
    inside(coded('ENOTFOUND')),
    inside(coded('UND_ERR_HEADERS_TIMEOUT')),
    inside(new AggregateError([coded('ETIMEDOUT'), coded('ENETUNREACH')])),
    answer(500),
    answer(503),
    inside(answer(502)),
  ])
    assert.equal(isSilent(error), true, String(error))
  // Without a network. The sign-in library gives such a request a status too, for some of
  // them the one of a no. The last three come from our own resolver.
  const request = new Request('https://pds.example')
  for (const code of [
    ...['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH'],
    ...['ETIMEOUT', 'ESERVFAIL', 'EREFUSED'],
  ]) {
    const wrapped = FetchRequestError.from(request, inside(coded(code)))
    if (code === 'ENOTFOUND') assert.equal(wrapped.statusCode, 400)
    for (const error of [inside(coded(code)), wrapped, inside(wrapped)])
      assert.equal(isSilent(error), true, `${error} ${code}`)
    // Another server that answered with a no still counts more.
    assert.equal(isSilent(new AggregateError([answer(403), wrapped])), false, code)
  }
  const loop = Error('x')
  loop.cause = loop
  for (const error of [
    answer(400),
    answer(401),
    answer(403),
    answer(404),
    // It is there, and asks us to wait.
    answer(429),
    // One that answered with a no counts more than another one that is lost.
    new AggregateError([answer(403), coded('ECONNRESET')]),
    new UsageError('No access'),
    inside(new UsageError('No access')),
    new FetchResponseError(new Response(null), 502, 'Response too large'),
    Error('Something else'),
    // Bugs of ours have codes too.
    coded('ERR_INVALID_ARG_TYPE'),
    loop,
    undefined,
    'text',
  ])
    assert.equal(isSilent(error), false, String(error))
})
