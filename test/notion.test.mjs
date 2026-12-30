import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { notion, notionSchema } from '../src/notion.mjs'
import { linear } from '../src/linear.mjs'
import { loginTarget, profileTarget } from '../src/profile.mjs'
import {
  demo,
  fixture,
  pageId,
  heading,
  paragraph,
  duplicate,
} from '../scripts/demo-sources.mjs'
import { data, uuid } from '../scripts/demo-linear.mjs'

const page = 'https://www.notion.so/example/Title-' + pageId.replaceAll('-', '') + '?pvs=4'
const blockURL = page + '#' + paragraph.replaceAll('-', '')
const inspect = (selector, options) =>
  notion(['inspect', selector], undefined, undefined, options)

test('inspect works without a Space profile and never accepts write flags', async () => {
  const { source, automaticSharing } = await linear(
    ['inspect', 'DEMO-42'],
    undefined,
    undefined,
    {
      env: { LINEAR_API_KEY: 'fixture' },
      fetch: async (_url, init) => {
        assert.equal(init.headers.authorization, 'fixture')
        return Response.json({ data })
      },
    },
  )
  assert.equal(source.capture.title, data.issue.title)
  assert(!automaticSharing)
  for (const [name, value] of [
    ['linear', 'DEMO-42'],
    ['notion', pageId],
  ]) {
    assert.throws(
      () =>
        execFileSync(process.execPath, ['bin/droidspace.mjs', name, 'inspect', value], {
          env: { PATH: process.env.PATH },
          stdio: 'pipe',
        }),
      (e) => /Set .*TOKEN/.test(e.stderr.toString()),
    )
  }
  await assert.rejects(
    inspect('https://notion.so.invalid/' + pageId, fixture().options),
    /Notion page UUID/,
  )
  await assert.rejects(inspect(page + '#bogus', fixture().options), /page link/)
  await assert.rejects(inspect(page + '&p=' + uuid(99), fixture().options), /Ambiguous/)
  await assert.rejects(notion(['inspect', pageId, '--approve', 'digest']), /Notion/)
})

test('paginated depth-first traversal retains anchors and never follows a subpage', async () => {
  const { options, calls, quote } = fixture()
  const { source } = await inspect(page, options)
  assert.equal(source.pageId, pageId)
  assert.deepEqual(
    source.capture.blocks.map((b) => b.id),
    [heading, paragraph, duplicate, uuid(14)],
  )
  assert.equal(source.capture.blocks[1].parentId, heading)
  assert.equal(source.capture.blocks[1].spans[0], quote)
  assert.equal(calls.length, 6)
  assert(!JSON.stringify(source).includes('Private page'))
  const selected = (await inspect(blockURL, options)).source
  assert.deepEqual(selected.capture.blocks, [source.capture.blocks[1]])
  await assert.rejects(inspect(page + '#' + uuid(99), options), /Selected block/)
})

test('reject drift, duplicate IDs, cyclic cursors, trash, interrupted and inaccessible reads', async () => {
  const { options, page: metadata, rows } = fixture()
  const fetch = options.fetch
  let count = 0
  await assert.rejects(
    inspect(pageId, {
      ...options,
      fetch: (url, init) => {
        if (url.includes('/pages/') && count++)
          metadata.last_edited_time = '2026-12-02T12:04:00.000Z'
        return fetch(url, init)
      },
    }),
    /changed/,
  )
  metadata.in_trash = true
  await assert.rejects(inspect(pageId, options), /removed/)
  metadata.in_trash = false
  rows[pageId][1].id = paragraph
  await assert.rejects(inspect(pageId, options), /Incomplete/)
  for (const response of [
    () =>
      Response.json({ object: 'list', results: [], has_more: true, next_cursor: 'again' }),
    () => new Response('sensitive details', { status: 403 }),
    () => new Response('sensitive details', { status: 429 }),
    () => new Response('x'.repeat(4194305)),
  ])
    await assert.rejects(
      inspect(pageId, {
        ...options,
        fetch: (url, init) => (url.includes('/blocks/') ? response() : fetch(url, init)),
      }),
      /Incomplete|read failed|rate limit|too large/,
    )
})

test(
  'Linear → decision → exact Notion passage and Git on one authorized scan per call',
  { timeout: 360000 },
  async () => {
    await demo(
      async ({
        lab,
        reader,
        profile,
        message,
        source,
        pages,
        issues,
        link,
        spec,
        cited,
      }) => {
        const { space, bob, carol, admin, settle } = lab
        assert.throws(() => loginTarget(space, 'notion'))
        assert.match(
          profileTarget(space, 'notion').scope,
          /collection=at\.droidspace\.source\.notion&action=read&action=create$/,
        )
        assert.deepEqual(spec.capture.omitted, [{ id: uuid(14), type: 'child_page' }])
        assert.equal(cited.ref.cid, spec.ref.cid)
        const read = (...args) => notion(args, reader, profile, source.options)
        const send = (...args) =>
          notion(args, pages, { space, role: 'notion', identifier: bob }, source.options)
        const same = await read('quote', link, duplicate)
        assert.equal(same.passage.text, cited.passage.text)
        assert.notEqual(same.passage.anchor, cited.passage.anchor)
        await assert.rejects(read('quote', link, uuid(14)), /No quoted text/)
        const ref = await send('reference', pageId, message)
        assert.deepEqual(Object.keys(ref.value).sort(), ['$type', 'pageId', 'target'])
        const saved = await send('reference', pageId, message, '--approve', ref.approval)
        await settle()
        await assert.rejects(read('quote', saved.id, paragraph), /No quoted text/)
        const args = ['capture', blockURL, message]
        const review = await send(...args)
        assert.equal(review.value.capture.blocks.length, 1)
        await assert.rejects(
          issues
            .open(space)
            .createAdditional(notionSchema, 'denied', review.value, () => true),
          { status: 403, error: 'ScopeMissingError' },
        )
        source.rows[heading][0].paragraph.rich_text[0].plain_text = 'Revised quote.'
        await assert.rejects(send(...args, '--approve', review.approval), /Review/)
        const next = await send(...args)
        const receipt = await send(...args, '--approve', next.approval)
        await settle()
        assert.equal((await send(...args, '--approve', next.approval)).created, false)
        assert.equal(
          (await read('quote', receipt.id, paragraph)).passage.text,
          'Revised quote.',
        )
        assert.equal((await read('quote', link, paragraph)).passage.text, source.quote)
        assert.equal(
          (await read('resolve', link)).live.capture.blocks[1].text,
          'Revised quote.',
        )
        assert.equal((await read('list', paragraph)).total, 2)
        await admin.remove(carol)
        await settle()
        await assert.rejects(read('quote', link, paragraph), { error: 'SpaceNotFound' })
      },
    )
  },
)
