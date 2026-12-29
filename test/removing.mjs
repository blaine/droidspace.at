// An owner, the people in their Space, and servers that can fail. Nothing here is real.
import { past } from '../src/coming-back.mjs'
import { command } from '../src/commands.mjs'
import { formerNote, hidingRow, listRows } from '../src/former.mjs'
import { loginTarget, profileTarget } from '../src/profile.mjs'
import { rowPath } from '../src/room.mjs'
import { limitedSpace } from './limited.mjs'

export const owner = 'did:web:owner.example'
export const [bob, dan, eve, fay] = ['bob', 'dan', 'eve', 'fay'].map(
  (name) => 'did:web:' + name + '.example',
)
export const space = 'at:space/' + owner + '/at.droidspace.project/lab'
export const { scope } = profileTarget(space, 'owner')
export const { scope: earlier } = loginTarget(space, 'owner')
export const nothing = () => Error('No answer')
const theirs = new Map([['a/b', { collection: 'a', rkey: 'b', cid: 'c' }]])

// Bob and Dan can write, and only Bob has shared something. `fails` names what the servers
// don't do, and `lost` what they do without an answer.
export async function lab({ sharing = [bob] } = {}) {
  const world = limitedSpace(space, owner, [bob, dan])
  world.members.push({ did: eve, read: true, write: false })
  const s = {
    ...{ world, log: [], rows: new Map(), reason: undefined, reads: 0 },
    ...{ active: new Set([owner, ...sharing]), removed: new Set([fay]) },
    ...{ fails: [], lost: [] },
  }
  async function ask(name, work) {
    const index = s.fails.indexOf(name)
    if (index >= 0) {
      s.fails.splice(index, 1)
      throw nothing()
    }
    const result = await work()
    if (s.lost.includes(name)) throw nothing()
    return result
  }
  const change = (did, member) => {
    const at = world.members.findIndex((m) => m.did === did)
    world.members.splice(at, 1, ...(member ? [member] : []))
    s.active.delete(did)
  }
  const project = {
    ...world.project,
    members: () => ask('members', async () => structuredClone(world.members)),
    snapshot: async () => (await project.snapshotWithCollections([], () => [])).result,
    snapshotWithCollections: (...args) => (
      s.reads++,
      world.project.snapshotWithCollections(...args)
    ),
    standing: () =>
      ask('standing', async () => {
        const { active, removed, rows } = s
        const members = structuredClone(world.members)
        return { members, active, removed, rows: new Map(rows) }
      }),
    membersAnd: async (person) => {
      const { removed, rows } = s
      const members = await project.members()
      const active = s.active && [...s.active]
      return { members, past: past(space, { rows, active, removed }, person) }
    },
    keepable: async (person) => {
      s.log.push('look ' + person)
      if (s.reason) return { reason: s.reason }
      return { rows: await listRows(space, person, theirs) }
    },
    store: async (rows) => {
      for (const row of rows)
        await ask('store', async () => {
          const what = row.record.shown === false ? 'hide' : 'list'
          s.log.push(row.collection === formerNote ? what : 'part')
          s.rows.set(rowPath(row), { ...row, cid: 'c' + s.log.length })
        })
    },
    grant: (did, role) =>
      ask('take', async () => {
        s.log.push('reader ' + did)
        change(did, { did, read: true, write: role === 'writer' })
      }),
    remove: (did) =>
      ask('take', async () => {
        s.log.push('remove ' + did)
        change(did)
        return did
      }),
  }
  const account = { did: owner, open: () => project }
  const session = { role: 'owner', space, identifier: owner, profile: 'test', scope }
  s.run = (...args) => command(args, account, s.session, s.options)
  s.approve = async (...args) => {
    const { approval } = await s.run(...args)
    s.log.length = 0
    return s.run(...args, '--approve', approval)
  }
  const at = { createdAt: '2026-02-01T09:00:00.000Z' }
  s.talk = (repo, key) => world.say(repo, key, { title: 'Title of ' + key, ...at })
  await s.talk(owner, 'plan')
  for (const did of sharing) await s.talk(did, 'heat')
  return Object.assign(s, { project, account, session, options: { keeping: true } })
}
/** The owner kept what this person shared, at an earlier removal. */
export const list = async (s, person = bob) => {
  for (const row of await listRows(space, person, theirs))
    s.rows.set(rowPath(row), { ...row, cid: 'l' })
}
export const hide = (s, person = bob) => {
  const row = hidingRow(space, person)
  s.rows.set(rowPath(row), { ...row, cid: 'h' })
}
