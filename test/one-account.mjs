// What one account shared in a Space, and its agreement, without servers: Bob in Alice's garden.
import assert from 'node:assert/strict'
import { askedKey } from '../src/agreement.mjs'
import { agreement, agreementKey } from '../src/former.mjs'
import { requireConfirmed } from '../src/coming-back.mjs'
import { fromAgent } from '../src/transport.mjs'

export const service = 'https://pds.example.org'
export const alice = 'did:web:alice.example.org'
export const bob = 'did:web:bob.example.org'
export const space = 'at:space/' + alice + '/at.droidspace.project/garden'

// Only an answer by the server of a Space says that somebody has no access.
const document = {
  id: alice,
  service: [
    { id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: service },
  ],
}
const no = async () => Response.json({ error: 'SpaceNotFound' }, { status: 400 })
const token = async () => Response.json({ token: 'synthetic' })
/** The refusal of a read, or what follows if Bob's own server says the same: nothing. */
export const denied = (by = 'space') =>
  fromAgent(
    { did: bob, fetchHandler: by === 'own' ? no : token },
    { fetch: no, didResolver: { resolve: async () => document } },
  )
    .open(space)
    .members()
    .then(assert.fail, (error) => error)
// A Space with what an account shared in it, without servers. `at` says what is there now.
export function world() {
  const at = { member: 'writer', agreed: false, asked: false, items: 0, fails: undefined }
  const calls = []
  const row = (rkey) => ({
    ref: { space, repo: bob, collection: agreement, rkey, cid: 'cid-' + rkey },
    value: { $type: agreement, space, terms: 1, createdAt: '2026-12-28T10:00:00.000Z' },
  })
  const members = async () => {
    if (at.member === 'none') throw await denied()
    const write = at.member === 'writer'
    return [
      { did: alice, read: true, write: true },
      { did: bob, read: true, write },
    ]
  }
  const rows = () => [
    ...(at.agreed ? [row(agreementKey)] : []),
    ...(at.asked ? [row(askedKey)] : []),
  ]
  let confirmed
  const project = {
    members,
    confirmReturn: (id) => (confirmed = id),
    async ownAgreement() {
      const state = at.agreed ? 'agreed' : at.asked || !at.items ? 'needed' : 'before'
      return {
        state,
        asked: at.asked,
        value: at.agreed ? row(agreementKey).value : undefined,
      }
    },
    async agree() {
      requireConfirmed(at.returning, confirmed)
      calls.push('agree')
      if (at.fails) throw at.fails
      if (at.agreed) return false
      return (at.agreed = at.asked = true)
    },
    async snapshotWithCollections(schemas, discover) {
      const found = await members()
      discover(() => [])
      const { returning } = at
      return { members: found, result: { snapshot: { space, records: [] }, returning } }
    },
    withoutAccess: async () => ({
      ...{ members: [], select: () => [] },
      result: { withoutAccess: true, snapshot: { space, records: [] } },
    }),
    ownRows: async () => rows(),
    async *ownPages() {
      const collection = 'at.droidspace.project.message'
      for (let i = 0; i < at.items; i++)
        yield {
          ref: { space, repo: bob, collection, rkey: 'm' + i, cid: 'cid' },
          ...{ value: { text: 'Private words' }, bytes: 10, archived: 0 },
        }
    },
    async withdraw(name, keys, allowed) {
      allowed(at.member === 'none' ? [] : await members())
      requireConfirmed(at.returning, confirmed)
      calls.push(['withdraw', name, ...keys].join(' '))
      at.agreed = false
      return 1
    },
  }
  return { at, calls, project }
}
