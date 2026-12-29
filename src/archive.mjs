import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { open, realpath, stat } from 'node:fs/promises'
import { basename, dirname, resolve } from 'node:path'
import { cidForLex } from '@atproto/lex-cbor'
import { isValidDid, SpaceRef } from '@atproto/syntax'
import { incomplete, keptWriters, silentWriters } from './left-out.mjs'
import { hasCut, identity, reconstruct, ref } from './model.mjs'
import { supported } from './namespace.mjs'
import { pin } from './wire.mjs'

export const help = `  archive export FILE [--approve DIGEST]   Preview a private plaintext copy, then create once
  archive verify FILE [--sha256 DIGEST]    Check local archive offline
  archive reconstruct FILE [--sha256 DIGEST]   Print private untrusted history offline
Use a private local directory (0700). Copies survive revocation. See docs/recovery.md.`

const format = 'droidspace.snapshot.v1'
const limit = 32 * 1024 * 1024
const hash = (data) => createHash('sha256').update(data).digest('hex')
const encode = (payload) =>
  JSON.stringify({ payload, checksum: hash(JSON.stringify(payload)) }) + '\n'

function check(ok) {
  if (!ok) throw Error('Invalid archive, approval, scope or file permissions')
}

function exact(value, keys) {
  check(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).length === keys.length &&
      keys.every((k) => Object.hasOwn(value, k)),
  )
}

function scope(space, reader) {
  const uri = SpaceRef.parse(space)
  check(
    supported(uri.spaceType) &&
      uri.toString() === space &&
      typeof reader === 'string' &&
      isValidDid(reader),
  )
}

// Rebuild the index solely from logical records. The transport has already
// removed historical pins, so only reattach revisions for available targets.
async function inspect(payload) {
  exact(payload, ['format', 'reader', 'space', 'capturedAt', 'records', 'omitted'])
  const { reader, space, capturedAt, records } = payload
  check(payload.format === format && new Date(capturedAt).toISOString() === capturedAt)
  scope(space, reader)
  check(
    Array.isArray(records) &&
      records.length <= 50000 &&
      Number.isSafeInteger(payload.omitted) &&
      payload.omitted >= 0 &&
      payload.omitted <= 50000 - records.length,
  )
  const revisions = new Map()
  const rows = records.map((row) => {
    exact(row, ['repo', 'collection', 'rkey', 'value', 'cid'])
    const { cid, ...record } = row
    const key = identity(ref(space, record))
    // Canonical base32 CIDv1, DAG-CBOR, SHA-256 (including padding bits).
    check(
      !revisions.has(key) &&
        typeof cid === 'string' &&
        /^bafyrei[a-h][a-z2-7]{50}[aeimquy4]$/.test(cid),
    )
    revisions.set(key, cid)
    return record
  })
  const history = reconstruct({ space, records: rows })
  const unavailable = new Set(
    history.gaps.filter((g) => g.field !== 'thread').map((g) => identity(g.from)),
  )
  const unchecked = []
  for (const row of history.records) {
    const source = ref(space, row)
    if (unavailable.has(identity(source))) unchecked.push(source)
    else {
      const cid = await cidForLex(pin(row.value, revisions))
      check(cid.toString() === revisions.get(identity(source)))
    }
  }
  return { ...history, revisions, unchecked }
}

async function readLocal(file) {
  const handle = await open(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  )
  try {
    const info = await handle.stat()
    check(info.isFile() && info.size > 0 && info.size <= limit)
    const bytes = Buffer.alloc(info.size + 1)
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    check(offset === info.size)
    return bytes.subarray(0, offset)
  } finally {
    await handle.close()
  }
}

async function destination(file) {
  const dir = dirname(file)
  const info = await stat(dir)
  check(info.isDirectory() && info.uid === process.getuid() && !(info.mode & 0o077))
  return resolve(await realpath(dir), basename(file))
}

export async function archive(args, account, config, options = {}) {
  const [op, name, flag, token] = args
  if (!args.length || (args.length === 1 && ['help', '--help', '-h'].includes(op)))
    return help
  check(
    ['export', 'verify', 'reconstruct'].includes(op) &&
      name &&
      !name.startsWith('-') &&
      (args.length === 2 ||
        (args.length === 4 &&
          flag === (op === 'export' ? '--approve' : '--sha256') &&
          /^[a-f0-9]{64}$/.test(token))),
  )
  const file = resolve(options.cwd ?? process.cwd(), name)
  if (op === 'export') {
    const reader = account.did
    const space = config.space
    scope(space, reader)
    check(config.identifier === reader && (!config.agent || config.agent.did === reader))
    const path = await destination(file)
    // snapshot() performs fresh private policy, roster and read checks on
    // both invocations. Never serialize the session or local collaboration state.
    const state = await account.open(space).snapshot()
    const { snapshot, revisions } = state
    check(snapshot.space === space)
    // This format has no place for a revision that isn't there, so nobody could verify
    // a record that names one.
    const complete = snapshot.records.filter((row) => !hasCut(row.value))
    // Also former writers who can't be read now, because nobody else says what a file lacks.
    const lost = (state.omitted ?? 0) + silentWriters(state).length
    const omitted = lost + snapshot.records.length - complete.length
    const records = complete.map((row) => ({
      ...row,
      cid: revisions.get(identity(ref(space, row))),
    }))
    const content = { format, reader, space, records, omitted }
    const payload = { ...content, capturedAt: new Date().toISOString() }
    const bytes = Buffer.from(encode(payload))
    check(bytes.length <= limit)
    const history = await inspect(payload)
    const approval = hash(JSON.stringify({ path, content }))
    const summary = {
      untrusted: true,
      reader,
      space,
      path,
      omitted,
      ...incomplete(state),
      ...keptWriters(state),
      records: records.length,
      gaps: history.gaps.length,
      uncheckedCids: history.unchecked.length,
    }
    if (!token)
      return {
        ...summary,
        preview: true,
        approval,
        notice:
          'Private plaintext including all available project text. Revocation cannot recall copies.',
      }
    check(token === approval && (await destination(file)) === path)
    const handle = await open(path, 'wx', 0o600)
    try {
      await handle.writeFile(bytes)
      await handle.sync()
    } finally {
      await handle.close()
    }
    return { ...summary, capturedAt: payload.capturedAt, sha256: hash(bytes) }
  }

  const bytes = await readLocal(file)
  const sha256 = hash(bytes)
  check(!token || token === sha256)
  const { payload } = JSON.parse(bytes.toString('utf8'))
  // Require the exact encoding, rejecting duplicate keys and trailing data.
  check(bytes.equals(Buffer.from(encode(payload))))
  const { space, reader, capturedAt } = payload
  const history = await inspect(payload)
  const summary = {
    untrusted: true,
    format,
    space,
    reader,
    capturedAt,
    sha256,
    omitted: payload.omitted,
    receiptMatched: !!token,
    records: history.records.length,
    gaps: history.gaps.length,
    uncheckedCids: history.unchecked.length,
  }
  if (op === 'verify') return summary
  return {
    ...summary,
    unchecked: history.unchecked,
    unresolved: history.gaps,
    snapshot: { space, records: history.records },
    revisions: Object.fromEntries(history.revisions),
  }
}

// Independent entry point deliberately has no login or export path.
if (import.meta.main) {
  try {
    const args = process.argv.slice(2)
    check(['verify', 'reconstruct'].includes(args[0]))
    console.log(JSON.stringify(await archive(args), null, process.stdout.isTTY ? 2 : 0))
  } catch {
    console.error('Offline archive check failed. Check the file, format and digest.')
    process.exitCode = 1
  }
}
