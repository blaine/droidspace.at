// A synthetic manager. It answers the JSON port in memory.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { run } from '../src/app.mjs'
import { hash } from '../src/check.mjs'
import { collection, digest } from '../src/manager.mjs'
import { PortError } from '../src/port.mjs'
import { offer } from '../src/record.mjs'
import * as source from '../src/source.mjs'
import { openStore } from '../src/store.mjs'
import { project, validate } from './contract.mjs'
import { example } from './example.mjs'

export const cid = 'b' + 'a'.repeat(58)
export const message = '8'.repeat(64)
const space = 'at:space/did:web:team.example/at.droidspace.project/orchard'
const writer = 'did:web:worker.example'
// Whoever wrote the message that an item can link to.
export const friend = 'did:web:friend.example'
const zero = { processed: 0, failed: 0, remaining: 0 }
export const itemOf = (record) =>
  project(record).passages.find((p) => p.field === 'source').anchor

export async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'app-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const world = example(dir)
  const audience = [
    ['did:web:reader.example', true, false],
    [writer, true, true],
  ]
  const release = {
    ...offer(await source.open(world.selector)),
    ...{ publisher: writer, key: 'key', cid, digest, space, collection },
  }
  const head = {
    ...{ enabled: true, status: 'installed', collection, publisher: writer, cid, space },
    ...{ choice: world.preset, offer: { cid, key: 'key' }, lensCid: cid },
    audience: hash(audience),
  }
  const target = { space, repo: friend, collection: 'at.droidspace.project.message' }
  Object.assign(target, { rkey: 'one', cid })
  const f = { dir, world, audience, release, head, target, records: [], reports: [] }
  // Writers whose server is silent, as { repo, reason }. An older manager says
  // only that someone is.
  f.unreadable = []
  f.older = false
  // The message that items link to was changed or deleted.
  f.gone = false
  const silent = (repo) => f.unreadable.some((row) => row.repo === repo)
  const needs = (repo) => {
    if (silent(repo)) throw new PortError('This needs a record by ' + repo)
  }
  f.calls = []
  // The writer takes back every version of an item, with a sign-in of their own.
  f.withdraw = (id) => (f.records = f.records.filter((r) => itemOf(r) !== id))
  // Return 'refused', 'down' or 'lost' to fail one request. A lost write arrives.
  // After 'crossed' it arrives too, but the item is withdrawn at that moment.
  f.fail = () => {}
  f.call = async (args, value) => {
    f.calls.push(args)
    const at = args[0] === 'apps' ? args.indexOf('--after') : -1
    const after = at > 0 && args[at + 1]
    const [group, op, , flag, approval] = after ? args.toSpliced(at, 2) : args
    const how = f.fail({ op: op ?? group, value, write: flag === '--approve' })
    if (how === 'refused') throw new PortError('Refused by the test.', 2)
    if (how === 'down') throw new PortError('No answer.')
    if (group === 'whoami') return { space, identifier: writer }
    if (group === 'memory') return memory(op, args[2])
    if (op === 'list') {
      const hidden = silent(writer)
      const status = f.head.enabled && hidden ? 'unavailable' : f.head.status
      return structuredClone({
        space,
        partial: f.unreadable.length > 0,
        ...(!f.older && { unreadable: f.unreadable }),
        releases: hidden ? [] : [f.release],
        installations: [{ ...f.head, status }],
      })
    }
    assert.deepEqual([group, args[2]], ['apps', cid])
    const report = op === 'report'
    const $type = 'at.droidspace.app.report'
    needs(writer)
    if (!report) {
      validate(value)
      for (const { target } of value.links) needs(target.repo)
    }
    if (report && value.failing) {
      const { failing, failed } = value
      assert(!value.stopped && failing.length && failing.length <= Math.min(20, failed))
      assert.deepEqual(failing, [...new Set(failing)].sort())
      // Readers find each only among this app's own records.
      for (const key of failing) assert(f.records.some((r) => hash(r) === key))
    }
    const preview = {
      ...{ preview: true, space, writer, audience: f.audience },
      value: report ? { $type, space, installation: cid, ...zero, ...value } : value,
      ...(!report && {
        rkey: hash(value),
        projection: project(value),
        installation: { installationCid: cid, digest },
      }),
    }
    const kept = () => !after || f.records.some((r) => hash(r) === after)
    if (!kept()) throw new PortError('Your last record was withdrawn.', 3)
    preview.approval = hash({ ...preview, after })
    if (!flag) return { ...preview, ...f.tamper }
    assert.equal(approval, preview.approval)
    const list = report ? f.reports : f.records
    const created = report || !list.some((r) => hash(r) === preview.rkey)
    if (how === 'crossed') f.withdraw(itemOf(value))
    if (created) f[report ? 'reports' : 'records'].push(value)
    if (!kept()) throw new PortError('Run droidspace withdraw ' + preview.rkey, 4)
    if (how === 'lost') throw new PortError('No answer.')
    return { created, ref: { space, repo: writer, collection, rkey: preview.rkey, cid } }
  }
  // Two rows per page. Another writer claims newer observations of each item.
  function memory(option, after) {
    const record = f.records.find((r) => hash(r) === option)
    const lost = f.gone || silent(f.target.repo)
    const linked = lost
      ? { kind: 'context', status: 'unavailable-or-changed' }
      : { kind: 'context', status: 'linked', id: message, cid }
    if (record && !silent(writer))
      return { item: { relations: record.links.map(() => linked) } }
    if (record || (option === message && lost))
      throw new PortError('Resource unavailable or changed.', f.unreadable.length ? 1 : 2)
    if (option === message)
      return { item: { messageId: message, ref: f.target, title: 'Fix the gauge' } }
    const own = f.records.map((value) => ({
      id: hash(value),
      ref: { space, repo: writer, collection, rkey: hash(value), cid },
      revision: project(value).revision,
      sourceAnchor: itemOf(value),
    }))
    const other = own.map((row) => ({
      ...row,
      id: hash(row.id),
      ref: { ...row.ref, repo: 'did:web:other.example' },
      revision: '2030-01-01T00:00:00.000Z',
    }))
    const rows = silent(writer) ? other : [...other, ...own]
    const start = option === '--after' ? rows.findIndex((r) => r.id === after) + 1 : 0
    const items = rows.slice(start, start + 2)
    return { items, ...(rows.length > start + 2 && { next: items.at(-1).id }) }
  }
  f.store = openStore('worker', dir)
  let clock = Date.parse('2026-06-01T00:00:00.000Z')
  f.now = () => new Date((clock += 1000)).toISOString()
  f.source = source
  f.run = (...args) => run(args, f)
  f.approve = async (...args) => {
    const { approval } = await f.run(...args)
    return f.run(...args, '--approve', approval)
  }
  f.connect = () => f.approve('connect', world.selector, cid)
  f.of = (id) => f.records.filter((r) => itemOf(r) === id)
  return f
}
