// A local capture helper for the example publishers only. Never load modules
// selected by a lens, an input record or a URL.
import * as discourse from './discourse.mjs'
import * as github from './github.mjs'
import * as tangled from './tangled.mjs'
import * as chat from './chat.mjs'
import { readFile } from 'node:fs/promises'
import { previewLens, parseDocument } from '../../src/lenses.mjs'

const tools = { discourse, github, tangled, chat }
const [name, sample, ...extra] = process.argv.slice(2)
if (
  !Object.hasOwn(tools, name) ||
  extra.length ||
  (sample !== undefined &&
    sample !== '--sample' &&
    !(name === 'github' && sample === '--discussion'))
) {
  console.error(
    'Use node examples/community/convert.mjs discourse|github|tangled|chat [--sample] < input.json',
  )
  process.exitCode = 1
} else {
  try {
    const tool = tools[name]
    let data
    if (sample) data = sample === '--discussion' ? tool.discussionSample : tool.sample
    else {
      if (process.stdin.isTTY) throw Error()
      const chunks = []
      let size = 0
      for await (const chunk of process.stdin) {
        size += chunk.length
        if (size > 2 * 1024 * 1024) throw Error()
        chunks.push(chunk)
      }
      data = JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)),
      )
    }
    const output = JSON.stringify(tool.convert(data))
    const { lenses } = parseDocument(
      await readFile(new URL('./' + name + '.json', import.meta.url), 'utf8'),
    )
    if (Buffer.byteLength(output) > 65536 || !previewLens(lenses, output)) throw Error()
    console.log(output)
  } catch {
    console.error(
      'Unsupported or incomplete capture. Check the input shape, 2 MiB input limit and 64 KiB output limit.',
    )
    process.exitCode = 1
  }
}
