// A synthetic Space with an app that shares issues with their comments and reviews.
// The offers, mappings and choices are ordinary records, as other clients write them.
import { createHash } from 'node:crypto'
import { cidForLex } from '@atproto/lex-cbor'
import { installationKey, nextInstallation, release, hash } from '../src/catalog.mjs'
import { offerKey, reportKey, roster } from '../src/apps.mjs'
import { identity, recordId } from '../src/model.mjs'
import {
  collectionsFor,
  appInstallation,
  appRelease,
  appReport,
  installationCollection,
  releaseCollection,
} from '../src/namespace.mjs'
import { serveRows } from './review.mjs'

export const collection = 'org.example.tracker.issue'
// Nothing that a reader gets may hold these words, once the choice excludes reviews.
export const secret = 'Quagmire forecast says the turbine invoice was falsified'
export const conversation = {
  id: 'conversation',
  label: 'Issue and comments',
  description: 'Without reviews.',
  fields: ['source', 'body', 'comment'],
}
export const everything = {
  id: 'everything',
  label: 'Everything',
  description: 'With reviews.',
  fields: ['source', 'body', 'comment', 'review'],
}
// Readers see the link in place of the title, which can say as much as a review.
export const reference = {
  id: 'reference',
  label: 'Reference only',
  description: 'The link.',
  fields: ['source'],
  title: 'source',
}
// The app promises the same as conversation, but the Space can't hold it.
export const promised = { id: 'promised', label: 'Promise', description: 'No reviews.' }
const part = (field, each) => ({
  field,
  each,
  anchor: 'id',
  text: 'text',
  authorId: 'authorId',
})
export const mapping = (change = {}) => ({
  version: 1,
  lenses: [
    {
      collection,
      version: 1,
      when: { path: 'format', equals: 1 },
      kind: 'issue',
      title: 'title',
      revision: 'updatedAt',
      losses: ['Synthetic.'],
      passages: [
        { field: 'source', anchor: 'id', text: 'url' },
        part('body', 'bodies'),
        part('comment', 'comments'),
        part('review', 'reviews'),
      ],
      relations: [{ kind: 'context', each: 'links', target: 'target' }],
      ...change,
    },
  ],
})
// Under a wide choice the title said something about a person. Then the owner chose
// reference, and the app shared the item again.
export const gossip = /zephyrine|sabbatical/i
export const retitled = (links = []) => {
  const item = { id: 'ISSUE-10', url: 'https://tracker.example.org/10', reviews: [], links }
  const title = 'Zephyrine starts her sabbatical'
  const updatedAt = '2026-01-03T00:00:00Z'
  return {
    old: issue({ ...item, title }),
    revised: issue({ ...item, title: item.url, updatedAt, bodies: [], comments: [] }),
  }
}
export const issue = (change = {}) => ({
  $type: collection,
  format: 1,
  id: 'ISSUE-7',
  url: 'https://tracker.example.org/7',
  title: 'Turbine stops at night',
  updatedAt: '2026-01-01T00:00:00Z',
  bodies: [{ id: 'b1', text: 'It stops shortly after midnight.', authorId: 'U_ada' }],
  comments: [{ id: 'c1', text: 'The breaker trips first.', authorId: 'U_bo' }],
  reviews: [{ id: 'r1', text: secret, authorId: 'U_cy' }],
  links: [],
  ...change,
})
const cid = async (value) => (await cidForLex(value)).toString()

// `kind` is what the app shares.
export function limitedSpace(space, owner, writers, kind = collection) {
  const members = [owner, ...writers].map((did) => ({ did, read: true, write: true }))
  const rows = []
  const talk = []
  const revisions = new Map()
  const kept = []
  let mapped, chosen
  const add = async (repo, collection, rkey, value) => {
    const ref = { space, repo, collection, rkey, cid: await cid(value) }
    const at = rows.findIndex(
      ({ ref: r }) => r.repo === repo && r.collection === collection && r.rkey === rkey,
    )
    if (at >= 0) rows.splice(at, 1)
    rows.push({ ref, value })
    return rows.at(-1)
  }
  const decide = async (name, value) => {
    const event = await add(owner, name, installationKey(kind, value.sequence), value)
    await add(owner, name, installationKey(kind, 1).slice(0, 64), value)
    return { ...value, cid: event.ref.cid }
  }
  const self = {
    space,
    members,
    rows,
    select: (names) => rows.filter((row) => names.includes(row.ref.collection)),
    put: add,
    async lens(publisher, document) {
      const { value, lens } = release(space, JSON.stringify(document))
      const { ref } = await add(publisher, releaseCollection, lens.digest, value)
      return { ...lens, publisher, releaseCid: ref.cid }
    },
    async offer(lens, choices, change = {}) {
      const { digest, releaseCid } = lens
      const names = { app: 'org.example.tracker.app', name: 'Tracker', summary: 'Issues.' }
      const base = { $type: appRelease, space, ...names, version: 1 }
      const value = { ...base, collection: kind, digest, releaseCid, choices, ...change }
      return { lens, ...(await add(lens.publisher, appRelease, offerKey(value), value)) }
    },
    // The owner selects a mapping alone, as catalog enable does.
    async enable(lens, enabled = true) {
      mapped = await decide(
        installationCollection,
        nextInstallation(space, lens, mapped, enabled),
      )
    },
    async install({ lens, ref }, choice) {
      await self.enable(lens)
      chosen = await decide(appInstallation, {
        $type: appInstallation,
        space,
        collection: kind,
        sequence: (chosen?.sequence ?? 0) + 1,
        previous: chosen?.cid ?? '',
        enabled: true,
        publisher: ref.repo,
        offer: { key: ref.rkey, cid: ref.cid },
        choice,
        lensCid: mapped.cid,
        audience: hash(roster(members)),
      })
    },
    // What the app says of a run, under the key that its content gives.
    report(repo, change = {}) {
      const base = { $type: appReport, space, installation: chosen.cid }
      const counts = { processed: 3, failed: 2, remaining: 0 }
      const value = { ...base, at: '2026-01-02T00:00:00.000Z', ...counts, ...change }
      return add(repo, appReport, reportKey(value), value)
    },
    async disconnect() {
      const { cid: previous, ...last } = chosen
      const sequence = last.sequence + 1
      chosen = await decide(appInstallation, {
        ...last,
        sequence,
        previous,
        enabled: false,
      })
    },
    // Straight into a repository, by whichever client.
    record: (
      repo,
      value,
      rkey = createHash('sha256')
        .update(repo + JSON.stringify(value))
        .digest('hex'),
    ) => add(repo, kind, rkey, value),
    // A conversation, or a message in one.
    async say(repo, rkey, value) {
      const [thread, message] = collectionsFor(space)
      const collection = value.title ? thread : message
      const createdAt = '2026-01-01T00:00:00.000Z'
      const whole = { $type: collection, createdAt, ...value }
      if (!value.title) whole.speaker = 'user'
      const at = { space, repo, collection, rkey }
      const revision = await cid(whole)
      talk.push({ repo, collection, rkey, value: whole })
      revisions.set(identity(at), revision)
      return { at, id: recordId(at) }
    },
    // The owner took away write access, and kept what this writer shared readable.
    leave(did) {
      members.find((m) => m.did === did).write = false
      kept.push(did)
    },
    remove(row) {
      rows.splice(
        rows.findIndex(({ ref }) => ref.cid === row.ref.cid),
        1,
      )
    },
    project: {
      requireRoom() {},
      ownerCatalog: async () => ({ members, select: self.select }),
      snapshotWithCollections: async (schemas, discover) => ({
        additional: serveRows(rows, schemas, discover),
        invalid: 0,
        members,
        result: {
          ...{ snapshot: { space, records: talk }, revisions },
          ...(kept.length && { kept: { accounts: kept, unread: [] } }),
        },
      }),
    },
  }
  return self
}
