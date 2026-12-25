// Only disposable projects and bundled synthetic records can be used here.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { catalogCommand } from '../src/catalog-command.mjs'
import { memory, queryMemory, resolveCitation } from '../src/memory.mjs'
import { snapshotCache } from '../src/cache.mjs'
import { walkthrough } from './demo-trail.mjs'
import { fingerprint, walkthroughHTML } from './walkthrough-html.mjs'

const args = process.argv.slice(2)
const options = args.filter((a) => a !== '--json')
if (options.length && (options.length !== 2 || options[0] !== '--html' || !options[1]))
  throw Error('Use npm run demo:catalog -- [--json] [--html NEW_FILE]')
const readerSha = await fingerprint()
let result
await walkthrough(async ({ lab }) => {
  const { space, settle, bob } = lab
  const cache = snapshotCache()
  try {
    const project = lab.open(cache)
    const read = () => memory(project, space)
    async function writer(role) {
      const account = await lab.catalogAccount(role)
      const session = { role, space, identifier: account.did }
      return async (args, json) => {
        const send = (args) => catalogCommand(account, session, args, () => json)
        // Only the lab approves. A production command always stops for review.
        const review = await send(args)
        const receipt = await send([...args, '--approve', review.approval])
        assert(receipt.created)
        await settle()
        return receipt.ref
      }
    }
    const publish = await writer('publisher')
    const curate = await writer('curator')
    const releases = new Map()
    for (const name of ['discourse', 'github', 'chat', 'tangled']) {
      const tool = await import('../examples/community/' + name + '.mjs')
      const data = tool.convert(tool.sample)
      const client = await lab.app(data.$type)
      await client.createRecord(data, 'first')
      if (tool.discussionSample)
        await client.createRecord(tool.convert(tool.discussionSample), 'second')
      await settle()
      const file = await readFile(
        new URL('../examples/community/' + name + '.json', import.meta.url),
        'utf8',
      )
      const proposed = await publish(['publish'], file)
      releases.set(name, { collection: data.$type, digest: proposed.rkey })
    }
    const before = await read()
    assert.equal(before.catalog.entries.length, 0)
    assert.equal(queryMemory(before, 'ferry').total, 0)
    for (const { digest } of releases.values()) await curate(['enable', bob, digest])
    const after = await read()
    const query = queryMemory(after, 'ferry')
    assert.equal(after.resources.length - before.resources.length, 5)
    assert.deepEqual(
      new Set(query.matches.map((hit) => hit.source)),
      new Set([...releases.values()].map((r) => r.collection)),
    )
    const fresh = await memory(lab.open(), space)
    for (const hit of query.matches) assert(resolveCitation(fresh, hit.citation))
    const github = releases.get('github').collection
    await curate(['disable', github])
    const disabled = await read()
    assert.equal(disabled.resources.length, after.resources.length - 2)
    for (const hit of query.matches)
      assert.equal(!!resolveCitation(disabled, hit.citation), hit.source !== github)
    assert.equal(readerSha, await fingerprint())
    result = {
      synthetic: true,
      readerSha,
      unchanged: true,
      before: before.resources.length,
      after: after.resources.length,
      disabled: disabled.resources.length,
      applications: [...releases].map(([name, { collection, digest }]) => ({
        name,
        collection,
        digest,
        records: after.resources.filter((r) => r.source === collection).length,
        status: disabled.catalog.entries.find((e) => e.collection === collection).status,
      })),
    }
    if (options.length)
      await writeFile(options[1], await walkthroughHTML(before, after, disabled), {
        flag: 'wx',
      })
  } finally {
    cache.clear()
  }
})
if (args.includes('--json')) console.log(JSON.stringify(result, null, 2))
else
  console.log(
    'Four reviewed project lenses · Three disposable servers · Five new resources\nVerified source citations and selective disable. Reader unchanged · ' +
      readerSha,
  )
