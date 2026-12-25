// Rehearse installing a reviewed lens after an unrelated app has published.
// Only the synthetic lab can reach the HTML exporter. No profile or live input.
import assert from 'node:assert/strict'
import { fingerprint, walkthroughHTML } from './walkthrough-html.mjs'
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { loadLenses } from '../src/lenses.mjs'
import { memory, queryMemory, resolveCitation } from '../src/memory.mjs'
import { demo } from './demo-sources.mjs'

const path = (name) => fileURLToPath(new URL('../' + name, import.meta.url))

async function run(html) {
  const readerSha = await fingerprint()
  let proof
  await demo(async ({ lab, spec, message }) => {
    const { collection, publish } = await import('../examples/field-notes/app.mjs')
    const original = await publish(await lab.app(collection), 'juniper', spec.target)
    await lab.settle()
    const reader = lab.open()
    const before = await memory(reader, lab.space)
    const lenses = await loadLenses(path('examples/field-notes/lenses.json'))
    const after = await memory(reader, lab.space, lenses)
    const query = 'restored the trail map'
    const hits = queryMemory(after, query).matches
    assert.equal(queryMemory(before, query).total, 0)
    assert.equal(after.resources.length, before.resources.length + 1)
    assert.equal(hits.length, 2)
    assert.equal(hits[0].text, hits[1].text)
    assert.notEqual(hits[0].citation, hits[1].citation)
    const fresh = await memory(lab.open(), lab.space, lenses)
    for (const hit of hits) {
      const { resource, passage } = resolveCitation(fresh, hit.citation)
      assert.equal(resource.ref.cid, original.cid)
      assert.equal(passage.anchor, hit.anchor)
      assert.equal(resource.messageId, message)
      assert(resource.relations.some((r) => r.id === message && r.cid === spec.target.cid))
      assert(!JSON.stringify(resource).includes('batteryPercent'))
    }
    assert.equal(await fingerprint(), readerSha)
    proof = {
      synthetic: true,
      readerSha,
      unchanged: true,
      collection,
      before: before.resources.length,
      after: after.resources.length,
      query,
      hits: hits.map(({ anchor, authorId, citation, text }) => ({
        anchor,
        authorId,
        citation,
        text,
      })),
      decision: { id: message, cid: spec.target.cid },
      sources: [
        ...new Set(queryMemory(after, 'reconnect').matches.map((m) => m.source)),
      ].sort(),
    }
    if (html) await writeFile(html, await walkthroughHTML(before, after), { flag: 'wx' })
  })
  return proof
}

const args = process.argv.slice(2)
const flags = args.filter((a) => a !== '--json')
if (flags.length && (flags.length !== 2 || flags[0] !== '--html' || !flags[1]))
  throw Error('Use npm run demo:memory -- [--json] [--html NEW_FILE]')
const result = await run(flags[1])
if (args.includes('--json')) console.log(JSON.stringify(result, null, 2))
else {
  console.log('Juniper Ridge · Synthetic project on three disposable PDSes')
  console.log(result.before + ' → ' + result.after + ' resources after loading Field Notes')
  for (const hit of result.hits)
    console.log(hit.anchor + ' · ' + hit.authorId + ' · ' + hit.text + '\n' + hit.citation)
  console.log(
    'Verified both passages and their decision link. Reader unchanged · ' +
      result.readerSha,
  )
  if (flags[1]) console.log('Offline walkthrough saved to ' + flags[1])
}
