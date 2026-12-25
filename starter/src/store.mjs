// One private file per profile. It holds the consent and the progress, and the
// text of a record only while its write is unconfirmed.
import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import manifest from '../package.json' with { type: 'json' }
import { check, InputError } from './check.mjs'
import { profileName } from './port.mjs'

export const folder = '.' + manifest.name
const isPrivate = (path) => {
  const { mode, uid } = fs.lstatSync(path)
  const ok = !(mode & 0o077) && uid === process.getuid()
  check(ok, 'App state must be private. Use mode 0700 for ' + folder + ', 0600 inside.')
}
function dead(lock) {
  try {
    const pid = Number(fs.readFileSync(lock, 'utf8'))
    return pid > 0 && !process.kill(pid, 0)
  } catch (e) {
    return e.code === 'ESRCH'
  }
}
function acquire(lock) {
  try {
    fs.writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 })
    return true
  } catch (e) {
    if (e.code !== 'EEXIST') throw e
    return false
  }
}
// Two processes can find the same dead lock. Only the holder of the second lock
// may remove the first, after checking it again.
function removeDead(lock) {
  if (!dead(lock) || !acquire(lock + '.stale')) return
  try {
    if (dead(lock)) fs.rmSync(lock)
  } finally {
    fs.rmSync(lock + '.stale')
  }
}

export function openStore(profile, home = homedir()) {
  // Checked on first use, so commands without state need no profile.
  function file() {
    const name = profileName(profile) + '.json'
    fs.mkdirSync(join(home, folder), { mode: 0o700, recursive: true })
    isPrivate(join(home, folder))
    return join(home, folder, name)
  }
  return {
    load() {
      if (!fs.existsSync(file())) return { version: 1 }
      isPrivate(file())
      try {
        const state = JSON.parse(fs.readFileSync(file(), 'utf8'))
        if (state.version === 1) return state
      } catch {}
      throw new InputError('Damaged local state. Use disconnect, then connect again.')
    },
    // Flush before replacing, so a pending record survives a power loss.
    save(state) {
      const next = file() + '.' + randomUUID()
      const options = { flag: 'wx', mode: 0o600, flush: true }
      try {
        fs.writeFileSync(next, JSON.stringify(state), options)
        fs.renameSync(next, file())
      } finally {
        fs.rmSync(next, { force: true })
      }
    },
    remove: () => fs.rmSync(file(), { force: true }),
    async exclusive(run) {
      const lock = file() + '.lock'
      removeDead(lock)
      check(acquire(lock), 'Another run is in progress. If none is, delete ' + lock + '*')
      try {
        return await run()
      } finally {
        fs.rmSync(lock)
      }
    },
  }
}
