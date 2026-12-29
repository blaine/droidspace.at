import { promisify } from 'node:util'
import { due, turn } from '../src/turns.mjs'
import { constants, crc32, deflateRaw, gzip } from 'node:zlib'

const { Z_SYNC_FLUSH } = constants
const deflate = promisify(deflateRaw)

// Whoever says nothing about gzip, or refuses it with q=0, gets plain text.
export function acceptsGzip(header = '') {
  return header.split(',').some((entry) => {
    const [name, ...params] = entry.split(';').map((part) => part.trim().toLowerCase())
    return name === 'gzip' && !params.some((part) => /^q=0(\.0*)?$/.test(part))
  })
}
// Keeps the compressed form of each file until the file changes. Only for a fixed list of
// names, because nothing else limits how much it keeps.
export function zipper(compress = zipper.compress) {
  const kept = new Map()
  return async (name, body) => {
    const known = kept.get(name)
    if (known?.body.equals(body)) return known.zipped
    const entry = { body, zipped: compress(body) }
    kept.set(name, entry)
    try {
      return await entry.zipped
    } catch (error) {
      if (kept.get(name) === entry) kept.delete(name)
      throw error
    }
  }
}
zipper.compress = promisify(gzip)

// Stored blocks of the deflate format: five bytes, and then the text as it is.
function store(bytes) {
  const blocks = []
  for (let at = 0; at < bytes.length; at += 65535) {
    const part = bytes.subarray(at, at + 65535)
    const start = Buffer.alloc(5)
    start.writeUInt16LE(part.length, 1)
    start.writeUInt16LE(part.length ^ 0xffff, 3)
    blocks.push(start, part)
  }
  return Buffer.concat(blocks)
}
/**
 * One gzip stream in which only the marked parts are compressed, each by itself. How well a
 * text compresses tells what else is in it. So a text that somebody else could choose must
 * never share a compressed part with one that they can't read. zlib can't be told to do
 * this: after `params(0)`, Node 24 goes on compressing.
 * @param {{ text: string|string[], zip?: boolean }[]} parts A long text comes in pieces.
 * @returns {Promise<Buffer[]>} One for each part. A browser can read each when it arrives.
 */
export async function partlyZipped(parts) {
  let sum = 0
  let size = 0
  const texts = []
  for (const { text } of parts) {
    const chunks = []
    for (const piece of [text].flat()) {
      if (due()) await turn()
      const chunk = Buffer.from(piece)
      sum = crc32(chunk, sum)
      chunks.push(chunk)
    }
    texts.push(Buffer.concat(chunks))
    size += texts.at(-1).length
  }
  const out = []
  // The flush ends it at a whole byte, and leaves the stream open.
  for (const [i, bytes] of texts.entries())
    out.push(
      parts[i].zip ? await deflate(bytes, { finishFlush: Z_SYNC_FLUSH }) : store(bytes),
    )
  const start = Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 255])
  // An empty last block, and then the checksum and the length of the text.
  const end = Buffer.from([1, 0, 0, 255, 255, 0, 0, 0, 0, 0, 0, 0, 0])
  end.writeUInt32LE(sum, 5)
  end.writeUInt32LE(size % 2 ** 32, 9)
  out[0] = Buffer.concat([start, out[0]])
  out.push(Buffer.concat([out.pop(), end]))
  return out
}
