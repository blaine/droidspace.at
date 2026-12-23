// The AT Protocol packages validate DID documents and OAuth responses with
// Zod 3, which keeps every error of an invalid array (GHSA-mrhx-c7xc-m3w5).
// One element costs an attacker two bytes and us up to 18 KB, so a byte limit
// alone is not enough. Limit the number of values before anything parses them.
const maxBytes = 256 * 1024
const maxValues = 1024

export class MetadataLimitError extends Error {}

// Requests that carry our own credential read project data. They keep the
// caller's response limit. Servers cannot influence this choice.
export function bounded(fetch) {
  return async (input, init) => {
    const response = await fetch(input, init)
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
