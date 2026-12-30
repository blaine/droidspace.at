import { createSafeFetch } from '@atproto-labs/fetch-node'

// The AT Protocol packages validate DID documents and OAuth responses with
// Zod 3, which keeps every error of an invalid array (GHSA-mrhx-c7xc-m3w5).
// One element costs an attacker two bytes and us up to 18 KB, so a byte limit
// alone is not enough. Limit the number of values before anything parses them.
const maxBytes = 256 * 1024
const maxValues = 1024

export class MetadataLimitError extends Error {}

/**
 * A `fetch` whose signal counts until the answer is read. Node's own passes the signal on through
 * objects that nothing holds once the headers are here. After Node has collected its garbage, a
 * server that stops in the middle of its answer holds us up far beyond the limit. Here the signal
 * ends the reading itself, and closes the connection.
 * @param {typeof globalThis.fetch} fetch
 * @returns {typeof globalThis.fetch}
 */
export function lasting(fetch) {
  return async (input, init) => {
    const response = await fetch(input, init)
    // As in fetch: only `null` switches off the signal of a request, and undefined doesn't.
    const own = input instanceof Request ? input.signal : undefined
    const signal = init?.signal === undefined ? own : init.signal
    if (!signal || !response.body) return response
    const answer = new Response(until(signal, response.body, input), response)
    for (const name of ['url', 'redirected', 'type'])
      Object.defineProperty(answer, name, { value: response[name] })
    return answer
  }
}
// Not with pipeThrough. That waits until somebody takes what it has read already, so an answer
// that nobody reads would keep its connection.
function until(signal, body, input) {
  const reader = body.getReader()
  let stop
  const over = () => signal.removeEventListener('abort', stop)
  const source = {
    // A request passes the caller's signal on only for as long as somebody holds the request.
    input,
    start(stream) {
      stop = () => {
        stream.error(signal.reason)
        reader.cancel(signal.reason).catch(() => {})
      }
      if (signal.aborted) stop()
      else signal.addEventListener('abort', stop, { once: true })
    },
    async pull(stream) {
      try {
        const { done, value } = await reader.read()
        if (signal.aborted) return
        if (!done) return stream.enqueue(value)
        over()
        stream.close()
      } catch (error) {
        over()
        throw error
      }
    },
    cancel(reason) {
      over()
      return reader.cancel(reason)
    },
  }
  return new ReadableStream(source, { highWaterMark: 0 })
}
/** Every guarded fetch comes from here, so that the library's own time limit counts too. */
export const safeFetch = (options) =>
  createSafeFetch({ ...options, fetch: lasting(globalThis.fetch) })

// Requests that carry our own credential read project data. They keep the
// caller's response limit. Servers cannot influence this choice.
export function bounded(fetch) {
  const send = lasting(fetch)
  return async (input, init) => {
    const response = await send(input, init)
    const headers = init?.headers ?? (input instanceof Request ? input.headers : undefined)
    if (new Headers(headers).has('authorization') || !response.body) return response
    let bytes = 0
    let values = 0
    for await (const chunk of response.clone().body) {
      bytes += chunk.length
      // Every further array element or object member needs a comma.
      for (const byte of chunk) if (byte === 0x2c) values++
      if (bytes > maxBytes || values > maxValues) {
        // Leaving this loop waits until both branches of the clone are cancelled.
        void response.body.cancel().catch(() => {})
        throw new MetadataLimitError('Identity or OAuth metadata is too large')
      }
    }
    return response
  }
}
