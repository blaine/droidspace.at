// A synthetic pull request that one person opened and another one reviewed, as an
// independent app shares it: with its own lens, which the Space owner selected.
import { createHash } from 'node:crypto'
import { cidForLex } from '@atproto/lex-cbor'
import { installationKey, nextInstallation, release } from '../src/catalog.mjs'
import { installationCollection, releaseCollection } from '../src/namespace.mjs'

export const words = 'This opens the valves even when the reservoir is nearly empty.'
export const [opener, reviewer] = ['U_tamsin', 'U_idris']
const collection = 'org.example.review.conversation'
const lens = {
  collection,
  version: 1,
  when: { path: 'format', equals: 1 },
  kind: 'reviewConversation',
  title: 'title',
  actor: 'authorId',
  losses: ['Synthetic.'],
  passages: [
    { field: 'source', anchor: 'id', text: 'url', authorId: 'authorId' },
    {
      field: 'reviewComment',
      each: 'reviewComments',
      anchor: 'id',
      text: 'body',
      authorId: 'authorId',
    },
  ],
  relations: [{ kind: 'context', each: 'links', target: 'target' }],
}
const conversation = {
  $type: collection,
  format: 1,
  id: 'PR_12',
  url: 'https://github.com/example/mistline/pull/12',
  title: 'Open the valves on a clock',
  authorId: opener,
  reviewComments: [{ id: 'PRRC_1', body: words, authorId: reviewer }],
}
/** The rows of a Space where writer runs the app and owner selected its lens. target is
 * a message that the pull request was shared with. */
export async function reviewed(space, writer, owner, target = undefined) {
  const record = { ...conversation, links: target ? [{ target }] : [] }
  const cid = async (value) => (await cidForLex(value)).toString()
  const row = async (repo, collection, rkey, value) => ({
    ref: { space, repo, collection, rkey, cid: await cid(value) },
    value,
  })
  const document = JSON.stringify({ version: 1, lenses: [lens] })
  const offered = release(space, document)
  const published = await row(writer, releaseCollection, offered.lens.digest, offered.value)
  const pin = { ...offered.lens, publisher: writer, releaseCid: published.ref.cid }
  const event = nextInstallation(space, pin, undefined, true)
  const key = installationKey(collection, event.sequence)
  const rkey = createHash('sha256')
    .update(JSON.stringify(await cid(record)))
    .digest('hex')
  return [
    published,
    await row(owner, installationCollection, key, event),
    await row(owner, installationCollection, key.slice(0, 64), event),
    await row(writer, collection, rkey, record),
  ]
}
/** What the transport returns for them. discover reads the catalog first. */
export function serveRows(rows, schemas, discover) {
  const pick = (names) => rows.filter((row) => names.includes(row.ref.collection))
  const chosen = [...schemas, ...discover(pick)]
  return rows.filter((row) => chosen.some((s) => s.matches(row.value)))
}
