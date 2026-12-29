// A synthetic manager. It answers the JSON port in memory.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { run } from '../src/app.mjs'
import { hash } from '../src/check.mjs'
import { collection, digest } from '../src/manager.mjs'
import { failure, PortError } from '../src/port.mjs'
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
  // What each of the next pages of the list lacks. The request after it lacks nothing,
  // as when a server refuses only some of them.
  f.unread = []
  // The same for the next times that one record or message is opened.
  f.unopened = []
  // The message that items link to was changed or deleted.
  f.gone = false
  const silent = (repo) => f.unreadable.some((row) => row.repo === repo)
  const needs = (repo) => {
    if (silent(repo)) throw new PortError('This needs a record by ' + repo)
  }
  f.calls = []
  // What the server of this account logs. It begins with the offer. `cut` is how many of
  // its oldest entries it no longer has, and a `forgetful` Droidspace can't read it at all.
  f.log = []
  f.cut = 0
  f.forgetful = false
  let clock = Date.parse('2026-06-01T00:00:00.000Z')
  const logged = (rkey, there) => {
    const rev = String(f.log.length + 1).padStart(13, '0')
    f.log.push({ rev, rkey, there, at: new Date(clock).toISOString() })
  }
  logged('key', true)
  const arrives = (value) => {
    if (f.records.some((r) => hash(r) === hash(value))) return false
    f.records.push(value)
    logged(hash(value), true)
    return true
  }
  // The writer takes back every version of an item, with a sign-in of their own. Or only
  // the older ones.
  f.withdraw = (id, stays = []) => {
    const taken = f.records.filter((r) => itemOf(r) === id && !stays.includes(r))
    f.records = f.records.filter((r) => !taken.includes(r))
    for (const value of taken) logged(hash(value), false)
  }
  f.withdrawOlder = (id) => f.withdraw(id, [f.of(id).at(-1)])
  // Requests that are still on their way arrive now.
  f.flying = []
  f.land = () => f.flying.splice(0).forEach(arrives)
  function became(rkey, since) {
    const log = f.log.slice(f.cut)
    const own = log.filter((row) => row.rkey === rkey && row.rev > since)
    const [created, deleted] = [true, false].map((t) => own.find((r) => r.there === t)?.at)
    const exists = f.records.some((r) => hash(r) === rkey)
    const times = { ...(created && { created }), ...(deleted && { deleted }) }
    if (own.at(-1)?.there === false) return { rkey, state: 'deleted', ...times }
    if (!deleted && !log.some((row) => row.rev === since))
      return { rkey, state: 'unknown', exists, ...times }
    return { rkey, state: exists ? 'there' : 'nothing-since', ...times }
  }
  // Return 'refused', 'needs', 'limit', 'down', 'lost' or 'late' to fail one request. A lost write
  // arrives, and a late one with f.land(). After 'crossed' it arrives too, but the item is
  // withdrawn at that moment.
  f.fail = () => {}
  f.call = async (args, value) => {
    f.calls.push(args)
    const at = args[0] === 'apps' ? args.indexOf('--after') : -1
    const after = at > 0 && args[at + 1]
    const [group, op, , flag, approval] = after ? args.toSpliced(at, 2) : args
    const how = f.fail({ op: op ?? group, value, write: flag === '--approve' })
    if (how === 'refused') throw new PortError('Refused by the test.', 2)
    if (how === 'needs') throw new PortError('Agree first.', 2, 'agreement')
    if (how === 'limit') throw new PortError('Wait a few minutes.', 5)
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
    if (op === 'history') {
      if (f.forgetful) throw new PortError('Unknown command.', 2)
      const [flag, since] = args.slice(-2)
      const keys = args.slice(2, -2)
      assert(flag === '--since' && keys.length && keys.length <= 50)
      assert.equal(new Set(keys).size, keys.length)
      needs(writer)
      return { space, untrusted: true, keys: keys.map((key) => became(key, since)) }
    }
    assert.deepEqual([group, args[2]], ['apps', cid])
    const report = op === 'report'
    const $type = 'at.droidspace.app.report'
    needs(writer)
    if (!report) {
      validate(value)
      for (const { target } of value.links) needs(target.repo)
    }
    // Readers get the name of the source only if the owner's choice says so.
    if (report && value.standing) {
      const { until, source, ...rest } = value.standing
      const hours = (Date.parse(until) - Date.parse(value.at)) / 3600000
      assert(!value.stopped && hours >= 48 && hours <= 14 * 24)
      assert.deepEqual(rest, {})
      const { namesSource } = f.release.choices.find((c) => c.id === f.head.choice)
      assert('source' in value.standing ? namesSource && source : true)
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
    const { rev } = f.log.at(-1)
    if (!flag) return { ...preview, ...(!report && !f.forgetful && { rev }), ...f.tamper }
    assert.equal(approval, preview.approval)
    // The manager sends nothing if that record is there, so nothing can be late or cross.
    const known = f.records.some((r) => hash(r) === preview.rkey)
    if (how === 'late') {
      if (!known) f.flying.push(value)
      throw new PortError('No answer.')
    }
    if (how === 'crossed' && !known) f.withdraw(itemOf(value))
    const created = report ? !!f.reports.push(value) : arrives(value)
    if (!kept()) {
      const id = hash(JSON.stringify([space, writer, collection, preview.rkey]))
      throw failure(4, '', 'Run droidspace withdraw ' + id)
    }
    if (how === 'lost') throw new PortError('No answer.')
    return { created, ref: { space, repo: writer, collection, rkey: preview.rkey, cid } }
  }
  // Two rows per page. Another writer claims newer observations of each item.
  function memory(option, after) {
    const record = f.records.find((r) => hash(r) === option)
    const writers = (record || option === message) && f.unopened.shift()
    const lost =
      f.gone ||
      silent(f.target.repo) ||
      (writers && writers.some((row) => row.repo === f.target.repo))
    const incomplete = writers && { incomplete: { about: 'Wait.', writers } }
    const linked = lost
      ? { kind: 'context', status: 'unavailable-or-changed' }
      : { kind: 'context', status: 'linked', id: message, cid }
    if (record && !silent(writer))
      return { ...incomplete, item: { relations: record.links.map(() => linked) } }
    if (record || (option === message && lost))
      throw new PortError('Resource unavailable or changed.', f.unreadable.length ? 1 : 2)
    if (option === message)
      return { item: { messageId: message, ref: f.target, title: 'Fix the gauge' } }
    if (option && option !== '--after')
      throw new PortError('Resource unavailable or changed.', 2)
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
    const unseen = f.unread.shift()
    const rows =
      silent(writer) || unseen?.some((row) => row.repo === writer)
        ? other
        : [...other, ...own]
    const start = option === '--after' ? rows.findIndex((r) => r.id === after) + 1 : 0
    const items = rows.slice(start, start + 2)
    return {
      ...(unseen && { incomplete: { about: 'Wait.', writers: unseen } }),
      items,
      ...(rows.length > start + 2 && { next: items.at(-1).id }),
    }
  }
  f.store = openStore('worker', dir)
  f.now = () => new Date((clock += 1000)).toISOString()
  f.wait = (hours) => (clock += hours * 3600000)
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
