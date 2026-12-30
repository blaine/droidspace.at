// The index and the text of each Space in sealed files of their own. Used by nothing yet.
//
// Each Space has its own folder and its own random key, and the full address is part of every
// seal. So a file in the wrong place doesn't open, and there is no condition on the Space that
// somebody could forget. Everything here is an aid: without it, a read only takes longer.
//
// - Only the live check of access can open anything, see `admit`.
// - One process for each folder. Another one would not see what this one has in memory, and
//   could undo it.
// - Deleting a Space deletes its key first. That says nothing about what the disk itself, or a
//   backup of both folders, still has.
// - This doesn't protect against a program that runs as the same OS user.
import { createCipheriv, createDecipheriv, createHash, createHmac } from 'node:crypto'
import { randomBytes, randomUUID } from 'node:crypto'
import { readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { cidForLex, decode, encode } from '@atproto/lex-cbor'
import { SpaceRef, isValidDid } from '@atproto/syntax'
import { frozen } from './cache.mjs'
import { due, turn } from './turns.mjs'
import { privateDirectory, readPrivate } from './vault.mjs'

/**
 * Raise this if a row gets other fields, and also if the same fields are made in another way,
 * such as titles that are cut elsewhere. Files of another format count as missing.
 */
export const format = 1
const day = 24 * 60 * 60 * 1000
// Counted from when the check was sent. Whoever needs longer checks again.
const lasting = 60 * 1000
const maxFile = 96 * 1024 * 1024
// What a seal adds. Whatever is saved can be read again.
const maxPlain = maxFile - 28
const hex = /^[a-f0-9]{64}$/

const reasons = {
  'no-access': 'This needs a new check of access.',
  outdated: 'Something newer was saved meanwhile. Read again.',
  invalid: 'This has something that may not be saved here.',
  mixed: 'The memory has another Space here. Nothing was shown.',
  unavailable: 'The files could not be read, written or deleted.',
}
/** Its text is fixed, so no address, title, text or path gets into a log. */
export class SpaceFilesError extends Error {
  /** @param {keyof typeof reasons} code */
  constructor(code) {
    super(reasons[code])
    this.code = code
  }
}
const fail = (code) => {
  throw new SpaceFilesError(code)
}
const must = (ok, code = 'invalid') => ok || fail(code)
// Errors of the file system name the path.
async function onDisk(run) {
  try {
    return await run()
  } catch (error) {
    if (error instanceof SpaceFilesError) throw error
    throw new SpaceFilesError('unavailable')
  }
}
const missing = (error) => {
  if (error?.code === 'ENOENT') return undefined
  throw error
}

/**
 * Keys in a folder of their own, away from the files. A server can use something else with
 * the same four functions.
 * @param {string} path Only for the keys of one folder of files.
 */
export function keyFolder(path) {
  const file = (name) => join(path, name + '.key')
  return {
    /** @returns {Promise<Buffer | undefined>} */
    async get(name) {
      const key = await readPrivate(file(name), 32).catch(missing)
      return key?.length === 32 ? key : undefined
    },
    async create(name) {
      await privateDirectory(path)
      const key = randomBytes(32)
      await rm(file(name), { force: true })
      await writeFile(file(name), key, { flag: 'wx', mode: 0o600 })
      return key
    },
    delete: (name) => rm(file(name), { force: true }),
    async names() {
      const all = (await readdir(path).catch(missing)) ?? []
      return all.filter((n) => n.endsWith('.key')).map((n) => n.slice(0, -4))
    },
  }
}

// What an index may hold, field by field. Anything else is refused, because it could be
// something that only one person may know, or text that nobody deletes.
const words = (most) => (v) => typeof v === 'string' && v.length <= most
const like = (pattern) => (v) => typeof v === 'string' && pattern.test(v)
const flag = (v) => typeof v === 'boolean'
const count = (v) => Number.isSafeInteger(v) && v >= 0
const list = (v) => Array.isArray(v)
const optional = (test) => Object.assign((v) => test(v), { optional: true })
const shapes = {
  index: {
    ...{ format: (v) => v === format, space: words(2048) },
    // A digest of all that the owner chose, such as mappings, apps and what stays readable.
    choices: like(hex),
    ...{ writers: list, rows: list },
  },
  writer: {
    did: isValidDid,
    // The commit that was checked last, and what the next changes are checked with.
    ...{ rev: like(/^[a-z2-7]{13}$/), data: like(hex) },
    state: like(/^[A-Za-z0-9+/]{2731}=$/),
  },
  row: {
    // Whose record it is, as the number of a writer above. So no row can be of anybody else.
    writer: count,
    collection: like(/^[a-zA-Z][a-zA-Z0-9.-]{0,316}$/),
    rkey: like(/^[a-zA-Z0-9._:~-]{1,512}$/),
    cid: like(/^b[a-z2-7]{58}$/),
    ...{ kind: words(128), title: words(1024) },
    // Whether it is the newest version of its item.
    current: flag,
    // Whether its text may lie beside this. Not if anything of it is held back.
    kept: flag,
    ...{ createdAt: optional(words(64)), updatedAt: optional(words(64)) },
    author: optional(words(2048)),
    // The row of its conversation.
    thread: optional(count),
    links: optional(list),
    counts: optional((v) => !!v && typeof v === 'object' && !list(v)),
  },
  // To another row here, or without one if that isn't here or has another version.
  link: { kind: words(128), row: optional(count), changed: optional(flag) },
  counts: { replies: optional(count), later: optional(count), older: optional(count) },
}
function shaped(value, shape) {
  must(!!value && typeof value === 'object' && !list(value))
  for (const key of Object.keys(value)) must(Object.hasOwn(shape, key))
  for (const [key, test] of Object.entries(shape))
    must(Object.hasOwn(value, key) ? test(value[key]) : test.optional)
}
function copyOf(record) {
  try {
    return decode(encode(record))
  } catch {
    fail('invalid')
  }
}
const pathOf = ({ collection, rkey }) => collection + '/' + rkey

/** Throws unless this is a whole index of this Space. */
async function checked(index, space) {
  shaped(index, shapes.index)
  must(index.space === space)
  const { writers, rows } = index
  for (const writer of writers) shaped(writer, shapes.writer)
  must(new Set(writers.map(({ did }) => did)).size === writers.length)
  const seen = new Set()
  const row = (n) => n === undefined || n < rows.length
  for (const item of rows) {
    if (due()) await turn()
    shaped(item, shapes.row)
    must(item.writer < writers.length && row(item.thread))
    for (const link of item.links ?? []) {
      shaped(link, shapes.link)
      must(row(link.row))
    }
    if (item.counts) shaped(item.counts, shapes.counts)
    seen.add(item.writer + ' ' + pathOf(item))
  }
  must(seen.size === rows.length)
}
// The text of a writer belongs to one commit and to the exact records that may be kept. If the
// owner holds one more back, the commit stays, and the text still doesn't open any more.
function textsOf({ writers, rows }) {
  const found = writers.map(({ did, rev, data }) => [did, { rev, data, cids: new Map() }])
  for (const row of rows) if (row.kept) found[row.writer][1].cids.set(pathOf(row), row.cid)
  for (const [, text] of found) {
    const lines = [...text.cids].map((line) => line.join(' ')).sort()
    text.digest = createHash('sha256').update(lines.join('\n')).digest('hex')
  }
  return new Map(found)
}

/**
 * @param {object} options
 * @param {string} options.directory For the files of all Spaces, and nothing else.
 * @param {ReturnType<typeof keyFolder>} options.keys
 * @param {number} [options.unused] How long a Space stays without a check.
 * @param {number} [options.maxLoaded] How many bytes of indexes stay in memory.
 * @param {() => number} [options.clock]
 * @param {(space: string) => string} [options.slotOf] Only for the test that mixes them up.
 */
export function spaceFiles({
  directory,
  keys,
  unused = day,
  maxLoaded = 64 * 1024 * 1024,
  clock = Date.now,
  slotOf = (space) => space,
}) {
  // --- Access
  const accesses = new WeakMap()
  // Those that haven't ended, by Space, so that a deletion can end them.
  const live = new Map()
  const forgotten = new Map()
  function end(state) {
    state.ended = true
    const others = live.get(state.space)
    others?.delete(state)
    if (!others?.size) live.delete(state.space)
  }
  // Once it has ended, it stays so, whatever the clock says later.
  function valid(state) {
    const now = clock()
    if (now < state.since || now >= state.since + lasting) end(state)
    return !state.ended
  }
  /**
   * Only the live check of access may get this function, and calls it after the Space's server
   * has let the asking person read.
   * @param {string} space The full address.
   * @param {number} since When that check was sent, not when it was answered.
   */
  function admit(space, since) {
    let ref
    try {
      ref = SpaceRef.parse(space).toString()
    } catch {}
    must(ref === space && Number.isFinite(since))
    for (const others of live.values()) for (const state of others) valid(state)
    for (const [other, at] of forgotten)
      if (clock() > at + 2 * lasting) forgotten.delete(other)
    // The Space can have been deleted while the check was on its way.
    const state = { space, since, ended: since <= (forgotten.get(space) ?? -Infinity) }
    if (!live.has(space)) live.set(space, new Set())
    live.get(space).add(state)
    valid(state)
    if (state.ended) end(state)
    const access = Object.freeze({ end: () => end(state) })
    accesses.set(access, state)
    return access
  }

  // --- Names, seals and the order of work
  // From a random secret, so whoever sees the folder can't check whether a Space is in it.
  let secret
  const naming = () =>
    (secret ??= (async () =>
      (await keys.get('names')) ?? (await keys.create('names')))().catch((error) => {
      secret = undefined
      throw error
    }))
  const named = async (...parts) =>
    createHmac('sha256', await naming())
      .update(JSON.stringify(parts))
      .digest('hex')
  const label = (...parts) =>
    Buffer.from(JSON.stringify(['droidspace.space-files', ...parts]))
  const labelOf = (space, did, text) =>
    label(format, space, 'text', did, text.rev, text.data, text.digest)
  function seal(key, about, plain) {
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 })
    cipher.setAAD(about)
    return Buffer.concat([nonce, cipher.update(plain), cipher.final(), cipher.getAuthTag()])
  }
  function unseal(key, about, sealed) {
    try {
      const nonce = sealed.subarray(0, 12)
      // Otherwise the end of a cut file could pass as a shorter tag, which is easy to guess.
      const cipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 })
      cipher.setAAD(about)
      cipher.setAuthTag(sealed.subarray(-16))
      return Buffer.concat([cipher.update(sealed.subarray(12, -16)), cipher.final()])
    } catch {}
  }
  // What concerns one Space happens in order, so nothing outlives a deletion.
  const queues = new Map()
  function inOrder(id, run) {
    const next = (queues.get(id) ?? Promise.resolve()).then(() => onDisk(run))
    const over = () => {
      if (queues.get(id) === ended) queues.delete(id)
    }
    const ended = next.then(over, over)
    queues.set(id, ended)
    return next
  }
  async function write(file, about, key, plain, at) {
    const temporary = file + '.' + randomUUID() + '.new'
    await writeFile(temporary, seal(key, about, plain), { flag: 'wx', mode: 0o600 })
    if (at !== undefined) await utimes(temporary, at / 1000, at / 1000)
    return temporary
  }

  // --- The indexes in memory, each with the number of the save that it came from
  const slots = new Map()
  const versions = new WeakMap()
  function put(id, slot) {
    const place = slotOf(slot.space)
    slots.delete(place)
    slots.set(place, { ...slot, id })
    versions.set(slot.index, slot.version)
    let total = [...slots.values()].reduce((sum, { bytes }) => sum + bytes, 0)
    for (const [other, { bytes }] of slots) {
      if (total <= maxLoaded || other === place) break
      slots.delete(other)
      total -= bytes
    }
  }
  const drop = (id) => {
    for (const [place, slot] of slots) if (slot.id === id) slots.delete(place)
  }
  const old = (at) => !(clock() >= at && clock() < at + unused)
  async function erase(id) {
    drop(id)
    // The key first, so an interruption leaves nothing readable. If one of them can't be
    // deleted, the other still is.
    const both = [
      () => keys.delete(id),
      () => rm(join(directory, id), { recursive: true, force: true }),
    ]
    let failed = 0
    for (const run of both) await run().catch(() => failed++)
    if (failed) fail('unavailable')
  }
  // The newest index of this Space, or nothing. In order.
  async function current(id, space) {
    const slot = slots.get(slotOf(space))
    if (slot) {
      if (slot.space !== space || slot.index.space !== space) {
        slots.delete(slotOf(space))
        fail('mixed')
      }
      if (!old(slot.at)) {
        // The one used last goes last.
        slots.delete(slotOf(space))
        slots.set(slotOf(space), slot)
        return slot
      }
      await erase(id)
      return
    }
    const file = join(directory, id, 'index')
    const info = await stat(file).catch(missing)
    if (!info) return
    const at = Math.round(info.mtimeMs)
    const key = !old(at) && (await keys.get(id))
    const plain =
      key && unseal(key, label(format, space, 'index'), await readPrivate(file, maxFile))
    if (!plain) return await erase(id)
    const { version, index } = JSON.parse(plain.toString())
    if (index.space !== space) fail('mixed')
    put(id, {
      ...{ space, version, at, index: frozen(index), bytes: plain.length },
      texts: textsOf(index),
    })
    return slots.get(slotOf(space))
  }

  // --- What an access opens
  function open(access) {
    const state = accesses.get(access)
    const alive = () => must(!!state && valid(state), 'no-access')
    alive()
    const { space } = state
    // Asked when it is called, when its turn comes, and before anything goes out.
    async function act(run) {
      alive()
      const id = await onDisk(() => named('space', space))
      const answer = await inOrder(id, () => {
        alive()
        return run(id)
      })
      alive()
      return answer
    }
    // An index that this module never gave out is no start, also if there is nothing yet.
    const same = (slot, from) => {
      const version =
        from === undefined ? undefined : (versions.get(from) ?? fail('outdated'))
      must(slot?.version === version, 'outdated')
    }
    return Object.freeze({
      /** The whole index, which nobody can change, or undefined. */
      index: () => act(async (id) => (await current(id, space))?.index),
      /**
       * The records of a writer that may be kept, by collection and key, as the newest index
       * has them. Undefined without a file. Take a record only if its CID is that of the row.
       * @param {string} did
       * @returns {Promise<Map<string, { cid: string, record: any }> | undefined>}
       */
      text: (did) =>
        act(async (id) => {
          const text = (await current(id, space))?.texts.get(did)
          if (!text) return
          const file = join(directory, id, await named('text', space, did))
          const sealed = await readPrivate(file, maxFile).catch(missing)
          if (!sealed) return
          const key = await keys.get(id)
          const plain = key && unseal(key, labelOf(space, did, text), sealed)
          if (!plain) {
            await rm(file, { force: true })
            return
          }
          const rows = decode(plain)
          const { cids } = text
          return new Map(
            rows.map(({ path, record }) => [path, { cid: cids.get(path), record }]),
          )
        }),
      /**
       * The check found nothing new, so the files stay for another day.
       * @param {any} from What `index()` gave.
       */
      confirm: (from) =>
        act(async (id) => {
          const slot = await current(id, space)
          must(!!slot, 'outdated')
          same(slot, from)
          const at = Math.max(slot.at, state.since)
          alive()
          await utimes(join(directory, id, 'index'), at / 1000, at / 1000)
          slot.at = at
        }),
      /**
       * A new index with the texts that changed. If this fails, there is the old index or
       * none, and at most the next read takes longer.
       *
       * **The read must not depend on who asks.** Today a read loads the asking account's own
       * records first, so who is left out for size can depend on that. Save only what comes
       * from a read that left out nobody for size, or that put the writers in an order
       * without looking at who asks. The caller has to see to it, this function can't.
       * @param {object} made
       * @param {any} made.index See `shapes`. Rows say with `kept` whether their text may be
       *   here. Titles follow the owner's choice.
       * @param {Map<string, { collection: string, rkey: string, record: any }[]>} [made.texts]
       *   By writer, each with every record whose row says `kept`. Without one here, the file
       *   that is there stays if nothing about it changed, and goes otherwise.
       * @param {any} [made.from] What `index()` gave when the read began, or nothing. If there
       *   is another one by now, this is refused: that one could already lack what somebody
       *   took back.
       * @returns {Promise<any>} The saved index, which is the next `from`.
       */
      async save({ index: given, texts = new Map(), from }) {
        alive()
        // A copy of our own. Nobody can change it between the check and the file.
        const version = randomUUID()
        let plain
        try {
          plain = Buffer.from(JSON.stringify({ version, index: given }))
        } catch {
          fail('invalid')
        }
        must(plain.length <= maxPlain)
        const { index } = JSON.parse(plain.toString())
        await checked(index, space)
        const next = textsOf(index)
        const bodies = new Map()
        for (const [did, records] of texts) {
          const { cids } = next.get(did) ?? fail('invalid')
          const rows = []
          for (const { collection, rkey, record } of records) {
            if (due()) await turn()
            const path = pathOf({ collection, rkey })
            // The words themselves decide, not what somebody says that their CID is. Also a
            // copy of our own.
            const own = copyOf(record)
            must(cids.get(path) === (await cidForLex(own)).toString())
            rows.push({ path, record: own })
          }
          must(new Set(rows.map(({ path }) => path)).size === cids.size)
          must(rows.length === cids.size)
          const body = encode(rows)
          must(body.length <= maxPlain)
          bodies.set(did, body)
        }
        return act(async (id) => {
          const slot = await current(id, space)
          same(slot, from)
          await privateDirectory(directory)
          const folder = join(directory, id)
          let key = slot && (await keys.get(id))
          if (!key) {
            await erase(id)
            key = await keys.create(id)
          }
          await privateDirectory(folder)
          // Text first. Until the index is there too, it doesn't open.
          const files = new Set(['index'])
          for (const [did, text] of next) {
            const file = await named('text', space, did)
            const body = bodies.get(did)
            const before = slot?.texts.get(did)
            const stays = ['rev', 'data', 'digest'].every((k) => before?.[k] === text[k])
            if (body || stays) files.add(file)
            if (!body) continue
            const temporary = await write(
              join(folder, file),
              labelOf(space, did, text),
              key,
              body,
            )
            alive()
            await rename(temporary, join(folder, file))
          }
          for (const name of await readdir(folder))
            if (!files.has(name)) await rm(join(folder, name), { force: true })
          const file = join(folder, 'index')
          const at = Math.max(slot?.at ?? 0, state.since)
          const temporary = await write(file, label(format, space, 'index'), key, plain, at)
          alive()
          await rename(temporary, file)
          put(id, {
            ...{ space, version, at, index: frozen(index), bytes: plain.length },
            texts: next,
          })
          return index
        })
      },
    })
  }

  return {
    admit,
    files: Object.freeze({
      /** The only way in. @param {ReturnType<typeof admit>} access */
      open,
      /**
       * Deletes the key and the files of a Space, and ends every access to it.
       *
       * On somebody's own machine, call this whenever access is denied. **On a server, never
       * because one person was refused**, or anybody who knows an address could throw away
       * everybody's files again and again. There, only if the Space's own server says that
       * the Space is deleted.
       * @param {string} space
       */
      async forget(space) {
        forgotten.set(space, clock())
        for (const state of [...(live.get(space) ?? [])]) end(state)
        const id = await onDisk(() => named('space', space))
        await inOrder(id, () => erase(id))
      },
      /** Deletes what nobody checked for a day, and what an interruption left behind. */
      async sweep() {
        const folders = await onDisk(
          async () => (await readdir(directory).catch(missing)) ?? [],
        )
        const ids = new Set([...folders, ...(await onDisk(() => keys.names()))])
        let failed = 0
        for (const id of ids)
          if (hex.test(id)) await inOrder(id, () => tidy(id)).catch(() => failed++)
        if (failed) fail('unavailable')
      },
    }),
  }
  async function tidy(id) {
    const folder = join(directory, id)
    const info = await stat(join(folder, 'index')).catch(missing)
    if (!info || old(Math.round(info.mtimeMs)) || !(await keys.get(id)))
      return await erase(id)
    for (const name of await readdir(folder))
      if (name.endsWith('.new')) await rm(join(folder, name), { force: true })
  }
}
