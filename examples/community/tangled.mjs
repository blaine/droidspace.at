import { l } from '@atproto/lex-schema'
import { isValidDatetime, isValidDid, isValidTid } from '@atproto/syntax'

// Synthetic org.tangled.track.getTicketView and org.tangled.feed.listComments.
const repo = 'did:web:repository.example'
const ticket = `at://${repo}/org.tangled.track.ticket/3m2aqk2j7ya2a`
const ticketCid = 'bafyreickkauenudq4ieiw4bfvpuamkmdbpyd26vvmjgv5eptgk6j2be5h4'
const markdown = 'org.tangled.markup.markdown'

export const sample = {
  issue: {
    uri: ticket,
    cid: ticketCid,
    repo: {
      did: repo,
      owner: { did: 'did:web:atlas.example', handle: 'atlas.example' },
      slug: 'trail-map',
      createdAt: '2026-01-01T00:00:00Z',
    },
    author: { did: 'did:web:pine.example', handle: 'pine.example' },
    title: { $type: markdown + '#inline', text: 'Map refresh loses ferry stops' },
    body: { $type: markdown, text: 'Preserve the **last good index** during refresh.' },
    state: 'open',
    createdAt: '2026-07-01T10:00:00Z',
  },
  comments: {
    total: 1,
    items: [
      {
        uri: `at://${repo}/org.tangled.feed.comment/3m2aqk2j7yb2a`,
        cid: 'bafyreicxqkyynb7gz6feql6dfuw3lmmw3cbbyrmkbqdjy2wphfjui3t3wu',
        subject: { uri: ticket, cid: ticketCid },
        editor: 'did:web:reed.example',
        body: { $type: markdown, text: 'Swap indexes only after the download finishes.' },
        createdAt: '2026-07-01T10:15:00Z',
      },
    ],
  },
}

const cid = l.string({ format: 'cid' })
function check(ok) {
  if (!ok) throw new TypeError('Invalid or incomplete Tangled issue')
}

function checkUri(uri, did, collection) {
  const key = uri.split('/').at(-1)
  check(isValidTid(key) && uri === `at://${did}/${collection}/${key}`)
}

export function convert({ issue, comments }) {
  const did = issue.repo.did
  check(isValidDid(did) && isValidDid(issue.author.did))
  checkUri(issue.uri, did, 'org.tangled.track.ticket')
  check(cid.matches(issue.cid) && isValidDatetime(issue.createdAt))
  check(
    !Object.hasOwn(issue, 'targetBranch') &&
      ['open', 'closed', 'completed'].includes(issue.state),
  )
  check(issue.title.$type === markdown + '#inline')
  const { items, cursor, total } = comments
  check(
    Array.isArray(items) &&
      cursor === undefined &&
      (total === undefined || total === items.length),
  )
  const hasBody = issue.body !== undefined
  const count = items.length + Number(hasBody)
  check(count > 0 && count <= 256)

  // Count the fields selected by the lens, including both uses of the opener DID.
  let remaining = 64 * 1024
  function take(value, max = remaining) {
    check(typeof value === 'string' && value.isWellFormed() && value.trim())
    const bytes = Buffer.byteLength(value)
    remaining -= bytes
    check(bytes <= max && remaining >= 0)
    return value
  }
  const seen = new Set()
  function passage({ uri, body }, authorId) {
    check(!seen.has(uri) && body.$type === markdown && isValidDid(authorId))
    seen.add(uri)
    return { anchor: take(uri, 512), authorId: take(authorId, 512), text: take(body.text) }
  }
  return {
    $type: 'example.tangled.issue',
    format: 'tangled-issue/1',
    sourceId: issue.uri,
    ticketCid: take(issue.cid, 512),
    state: issue.state,
    title: take(issue.title.text, 1024),
    authorId: take(issue.author.did, 512),
    description: hasBody ? [passage(issue, issue.author.did)] : [],
    comments: items.map((item) => {
      checkUri(item.uri, did, 'org.tangled.feed.comment')
      check(item.subject.uri === issue.uri && cid.matches(item.subject.cid))
      check(cid.matches(item.cid) && isValidDatetime(item.createdAt))
      // A comment can predate the captured version of its ticket.
      return { ...passage(item, item.editor), cid: item.cid, subjectCid: item.subject.cid }
    }),
  }
}
