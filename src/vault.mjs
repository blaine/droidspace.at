// Encrypted copies of verified repositories, so a restart does not download a
// whole project again. Files and keys live apart: a copy or backup of the
// files alone is unreadable, and deleting a key makes every copy unreadable.
// This does not protect against a process running as the same OS user.
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { cidForLex, decode, encode } from '@atproto/lex-cbor'

const format = 'droidspace.history.v1'
const maxFile = 96 * 1024 * 1024
const minute = 60000
const day = 24 * 60 * minute
const digest = (text) => createHash('sha256').update(text).digest('hex')
const missing = (error) => error?.code === 'ENOENT'

export async function privateDirectory(path) {
  await mkdir(path, { recursive: true, mode: 0o700 })
  const info = await stat(path)
  if (!info.isDirectory() || info.mode & 0o077 || info.uid !== process.getuid())
    throw Error('Expected an owner-only directory')
  return path
}
export async function readPrivate(path, limit) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.mode & 0o077 || info.uid !== process.getuid() || info.size > limit)
      throw Error('Expected an owner-only file')
    return await handle.readFile()
  } finally {
    await handle.close()
  }
}

/**
 * Every operation is best effort. Without a usable directory or key, reads
 * download the project as before.
 * @param {{ directory: () => string, keys?: () => string, interval?: number, maxAge?: number }} options
 */
export function historyVault({
  directory,
  keys = () => join(homedir(), '.droidspace', 'history-keys'),
  // An older copy is still useful: a read then asks for more changes.
  interval = 5 * minute,
  maxAge = 30 * day,
}) {
  // Loads, saves and deletions run in order, so nothing outlives a deletion.
  let queue = Promise.resolve()
  const saved = new Map()
  const forgotten = new Map()
  function enqueue(run) {
    const next = queue.then(run).catch(() => undefined)
    queue = next
    return next
  }
  // Several bb servers can share an OS user. Each manages only its own keys.
  const keyFolder = () => join(keys(), digest(directory()))
  const keyFile = (id) => join(keyFolder(), id + '.key')
  async function places(id) {
    // Resolve the data directory first. A host without one never gets a key.
    const folder = await privateDirectory(join(directory(), 'history'))
    await privateDirectory(keyFolder())
    return privateDirectory(join(folder, id))
  }
  async function secret(id, create) {
    try {
      const key = await readPrivate(keyFile(id), 32)
      if (key.length === 32) return key
    } catch (error) {
      if (!missing(error)) throw error
    }
    if (!create) return
    const key = randomBytes(32)
    await rm(keyFile(id), { force: true })
    await writeFile(keyFile(id), key, { flag: 'wx', mode: 0o600 })
    return key
  }
  const label = (key, repo) => Buffer.from(JSON.stringify([format, key, repo]))
  async function write(folder, key, repo, secret, { commit, rows, bytes }) {
    const { ver, space, rev, data } = commit
    const plain = encode({
      commit: { ver, repo: commit.repo, space, rev, data },
      bytes,
      rows: [...rows.values()].map(({ collection, rkey, record, bytes }) => ({
        collection, rkey, record, bytes,
      })),
    })
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', secret, nonce)
    cipher.setAAD(label(key, repo))
    const body = [nonce, cipher.update(plain), cipher.final(), cipher.getAuthTag()]
    const file = join(folder, digest(repo))
    const temporary = file + '.' + randomUUID()
    try {
      await writeFile(temporary, body, { flag: 'wx', mode: 0o600 })
      await rename(temporary, file)
    } catch (error) {
      await rm(temporary, { force: true })
      throw error
    }
  }
  async function read(folder, key, repo, secret) {
    const file = join(folder, digest(repo))
    let sealed
    try {
      sealed = await readPrivate(file, maxFile)
    } catch (error) {
      if (missing(error)) return
      throw error
    }
    try {
      const cipher = createDecipheriv('aes-256-gcm', secret, sealed.subarray(0, 12))
      cipher.setAAD(label(key, repo))
      cipher.setAuthTag(sealed.subarray(-16))
      const plain = Buffer.concat([cipher.update(sealed.subarray(12, -16)), cipher.final()])
      const { commit, bytes, rows } = decode(plain)
      const known = new Map()
      // Recompute each CID. The SDK checks them against the host's commit.
      for (const row of rows)
        known.set(row.collection + '/' + row.rkey, { ...row, cid: await cidForLex(row.record) })
      return { commit, bytes, rows: known }
    } catch {
      await rm(file, { force: true })
    }
  }
  async function erase(id) {
    // The key goes first, so an interruption leaves nothing readable.
    await rm(keyFile(id), { force: true })
    await rm(join(directory(), 'history', id), { recursive: true, force: true })
  }
  return {
    load(key, repo) {
      const id = digest(key)
      return enqueue(async () => {
        const folder = await places(id)
        const key32 = await secret(id, false)
        const state = key32 && (await read(folder, key, repo, key32))
        if (state) progress(key).revisions.set(repo, state.commit.rev)
        return state
      })
    },
    // Copy repositories that changed, and delete those no longer permitted.
    save(key, repos, permitted) {
      const id = digest(key)
      const token = forgotten.get(key)
      return enqueue(async () => {
        if (forgotten.get(key) !== token) return
        const now = Date.now()
        const state = progress(key)
        const due = now - state.at >= interval
        const changed = [...repos].filter(([repo, { commit }]) => {
          const revision = state.revisions.get(repo)
          return revision !== commit.rev && (due || revision === undefined)
        })
        const writers = [...permitted].sort().join()
        const used = now - state.used >= day
        if (!changed.length && writers === state.writers && !used) return
        const folder = await places(id)
        const key32 = await secret(id, true)
        if (used) await utimes(keyFile(id), now / 1000, now / 1000)
        state.used = now
        if (writers !== state.writers) {
          const keep = new Set([...permitted].map(digest))
          for (const name of await readdir(folder))
            if (!keep.has(name)) await rm(join(folder, name), { force: true })
          for (const repo of state.revisions.keys())
            if (!permitted.has(repo)) state.revisions.delete(repo)
          state.writers = writers
        }
        for (const [repo, value] of changed) {
          if (forgotten.get(key) !== token) return
          await write(folder, key, repo, key32, value)
          state.revisions.set(repo, value.commit.rev)
          state.at = now
        }
      })
    },
    // How much is kept of this project, or 0. Waits for nothing that is being saved.
    async size(key) {
      try {
        const folder = join(directory(), 'history', digest(key))
        const files = (await readdir(folder)).map((name) => stat(join(folder, name)))
        return (await Promise.all(files)).reduce((sum, { size }) => sum + size, 0)
      } catch {
        return 0
      }
    },
    forget(key) {
      forgotten.set(key, {})
      saved.delete(key)
      return enqueue(() => erase(digest(key)))
    },
    // Delete everything except these connections, and anything long unused.
    retain(connected) {
      const keep = new Set(connected.map(digest))
      for (const key of saved.keys())
        if (!keep.has(digest(key))) {
          forgotten.set(key, {})
          saved.delete(key)
        }
      return enqueue(async () => {
        const list = async (path) =>
          readdir(path).catch((error) => {
            if (missing(error)) return []
            throw error
          })
        const folders = await list(join(directory(), 'history'))
        const files = await list(keyFolder())
        for (const id of new Set([...folders, ...files.map((name) => name.replace(/\.key$/, ''))])) {
          if (!/^[0-9a-f]{64}$/.test(id)) continue
          const used = await stat(keyFile(id)).then(({ mtimeMs }) => mtimeMs, () => 0)
          if (!keep.has(id) || Date.now() - used > maxAge) await erase(id)
        }
      })
    },
    // Resolves when everything requested so far has finished.
    settled: () => queue,
  }
  function progress(key) {
    let state = saved.get(key)
    if (!state)
      saved.set(key, (state = { at: 0, used: 0, writers: undefined, revisions: new Map() }))
    return state
  }
}
