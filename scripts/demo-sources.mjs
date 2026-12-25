// Fabricated source responses and automatic approvals only on the disposable
// network. The CLI has no fixture flag or test credential fallback.
import assert from 'node:assert/strict'
import { recordId, runAction } from '../src/collaboration.mjs'
import { linear } from '../src/linear.mjs'
import { slack } from '../src/slack.mjs'
import { evidence } from '../src/evidence.mjs'
import { notion } from '../src/notion.mjs'
import { data, uuid } from './demo-linear.mjs'
import { walkthrough } from './demo-trail.mjs'

export const pageId = uuid(10),
  heading = uuid(11),
  paragraph = uuid(12),
  duplicate = uuid(13)
const edited = '2026-12-01T12:03:04.000Z'
const text = (plain_text) => [{ type: 'text', plain_text }]
function block(id, type, content, parent = pageId, has_children = false) {
  const kind = parent === pageId ? 'page_id' : 'block_id'
  return {
    object: 'block',
    id,
    type,
    parent: { type: kind, [kind]: parent },
    has_children,
    last_edited_time: edited,
    in_trash: false,
    [type]: { rich_text: text(content) },
  }
}

export function fixture() {
  const quote = 'After reconnect, read one snapshot before resuming live updates.'
  const page = {
    object: 'page',
    id: pageId,
    last_edited_time: edited,
    in_trash: false,
    properties: { Name: { type: 'title', title: text('Recovery specification') } },
  }
  const rows = {
    [pageId]: [
      block(heading, 'heading_2', 'Recovery', pageId, true),
      block(duplicate, 'paragraph', quote),
      block(uuid(14), 'child_page', 'Private page', pageId, true),
    ],
    [heading]: [block(paragraph, 'paragraph', quote, heading)],
  }
  const calls = []
  const options = {
    env: { NOTION_TOKEN: 'synthetic' },
    wait: async () => {},
    fetch: async (address, init) => {
      const url = new URL(address)
      assert.equal(url.origin, 'https://api.notion.com')
      assert.equal(init.method, 'GET')
      assert.equal(init.redirect, 'error')
      assert.equal(init.headers.authorization, 'Bearer synthetic')
      assert.equal(init.headers['Notion-Version'], '2026-12-01')
      calls.push(url.pathname)
      if (url.pathname === '/v1/pages/' + pageId) return Response.json(page)
      const items = rows[url.pathname.split('/')[3]]
      assert(items, 'unexpected page or block traversal')
      const start = Number(url.searchParams.get('start_cursor') ?? 0)
      const more = start + 1 < items.length
      return Response.json({
        object: 'list',
        results: items.slice(start, start + 1),
        has_more: more,
        next_cursor: more ? String(start + 1) : null,
      })
    },
  }
  return { page, rows, options, calls, quote }
}

export const slackRoot = '1796126400.000001'
export const slackReply = '1796126401.000002'
export const slackURL =
  'https://example.slack.com/archives/CEXAMPLE/p1796126401000002?thread_ts=' +
  slackRoot +
  '&cid=CEXAMPLE'

export function slackFixture() {
  const auth = { ok: true, team_id: 'TEXAMPLE', url: 'https://example.slack.com/' }
  const root = {
    type: 'message',
    ts: slackRoot,
    user: 'UDEMO1',
    text: 'Should we poll while offline?',
    reply_count: 1,
  }
  const reply = {
    type: 'message',
    ts: slackReply,
    thread_ts: slackRoot,
    user: 'UDEMO2',
    text: 'A reconnect refresh fixed the stale view in our test.',
  }
  const calls = []
  const options = {
    env: { SLACK_TOKEN: 'synthetic' },
    fetch: async (address, init) => {
      const url = new URL(address)
      assert.equal(url.origin, 'https://slack.com')
      assert.equal(init.redirect, 'error')
      assert.equal(init.headers.authorization, 'Bearer synthetic')
      calls.push(url.pathname)
      if (url.pathname === '/api/auth.test') {
        assert.equal(init.method, 'POST')
        return Response.json(auth)
      }
      assert.equal(url.pathname, '/api/conversations.replies')
      assert.equal(init.method, 'GET')
      assert.equal(url.searchParams.get('channel'), 'CEXAMPLE')
      assert.equal(url.searchParams.get('ts'), slackRoot)
      const cursor = url.searchParams.get('cursor')
      if (cursor) assert.equal(cursor, 'next+/=')
      return Response.json({
        ok: true,
        messages: [cursor ? reply : root],
        has_more: !cursor,
        response_metadata: { next_cursor: cursor ? '' : 'next+/=' },
      })
    },
  }
  return { auth, root, reply, calls, options }
}

export async function demo(check = async () => {}) {
  let summary
  await walkthrough(async ({ lab, trace }) => {
    const { space, bob, carol, settle } = lab
    const issues = await lab.linearWriter()
    const pages = await lab.notionWriter()
    const chats = await lab.slackWriter()
    const discussion = slackFixture()
    const source = fixture()
    const reader = { did: carol, open: () => lab.open() }
    const profile = { space, identifier: carol, role: 'reader' }
    const message = recordId(trace.decision.ref)
    const save = async (handler, writer, role, selector, options) => {
      const send = (...args) =>
        handler(
          ['capture', selector, message, ...args],
          writer,
          { space, identifier: bob, role },
          options,
        )
      const review = await send()
      assert(review.preview)
      const receipt = await send('--approve', review.approval)
      await settle()
      return receipt.id
    }
    await save(linear, issues, 'linear', data.issue.identifier, {
      env: { LINEAR_API_KEY: 'synthetic' },
      fetch: async () => Response.json({ data }),
    })
    const link = await save(notion, pages, 'notion', pageId, source.options)
    const chat = await save(slack, chats, 'slack', slackURL, discussion.options)
    const search = await evidence(lab.open(), space, 'reconnect')
    assert.deepEqual([...new Set(search.matches.map((m) => m.source))].sort(), [
      'droidspace',
      'linear',
      'notion',
      'slack',
    ])
    const hit = search.matches.find((m) => m.id === chat)
    assert.equal(hit.anchor, slackReply)
    assert.equal(hit.messageId, message)
    assert.equal(hit.text, discussion.reply.text)
    assert.deepEqual(
      search.contexts.find((c) => c.id === message).sources.map((s) => s.source),
      ['linear', 'notion', 'slack'],
    )
    const [issue] = (await linear(['list', data.issue.identifier], reader, profile)).items
    const [spec] = (await notion(['list', issue.messageId], reader, profile)).items
    assert.equal(spec.id, link)
    assert.equal(spec.target.cid, issue.target.cid)
    const cited = await notion(['quote', spec.id, paragraph], reader, profile)
    assert.equal(cited.passage.text, source.quote)
    const read = async (id) =>
      (
        await runAction(['read', id], {
          space,
          did: carol,
          state: () => lab.open().snapshot(),
        })
      ).item
    const decision = await read(issue.messageId)
    assert.equal(decision.revision, spec.target.cid)
    const git = await read(issue.gitLinkIds[0])
    assert.equal(git.oid, trace.changes[0].oid)
    summary = {
      issue: issue.identifier,
      title: issue.capture.title,
      decision: decision.text,
      discussion: hit.text,
      sources: search.contexts.find((c) => c.id === message).sources.map((s) => s.source),
      document: spec.capture.title,
      quote: cited.passage.text,
      block: cited.passage.anchor,
      revision: cited.ref.cid,
      commit: git.oid,
    }
    await check({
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
      chats,
      discussion,
      chat,
      search,
    })
  })
  return summary
}

if (import.meta.main) {
  const result = await demo()
  if (process.argv.includes('--json')) console.log(JSON.stringify(result, null, 2))
  else
    console.log(
      [
        'Synthetic Linear, Notion and Slack · Disposable OAuth project',
        result.issue + ' · ' + result.title,
        'Slack  “' + result.discussion + '”',
        'Decision  ' + result.decision,
        result.document + '  “' + result.quote + '”',
        'Block  ' + result.block,
        'Capture  ' + result.revision,
        'Git  ' + result.commit,
      ].join('\n'),
    )
}
