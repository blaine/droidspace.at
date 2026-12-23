import { createHash } from 'node:crypto'
const digest = (id) => createHash('sha256').update(id).digest('hex')
import { DatabaseSync } from 'node:sqlite'

// Scope bookmarks to the OAuth-verified account DID. No OAuth data.
export function directory(path) {
  const db = new DatabaseSync(path)
  db.exec(`CREATE TABLE IF NOT EXISTS recent (
    principal TEXT NOT NULL, space TEXT NOT NULL, service TEXT NOT NULL,
    role TEXT NOT NULL, UNIQUE(principal,space,service,role))`)
  db.exec(
    'CREATE TABLE IF NOT EXISTS sessions (digest TEXT PRIMARY KEY, principal TEXT NOT NULL, expires INTEGER NOT NULL)',
  )
  const put = db.prepare('INSERT INTO sessions VALUES (?,?,?)')
  const get = db.prepare(
    'SELECT principal,expires FROM sessions WHERE digest=? AND expires>?',
  )
  const remove = db.prepare('DELETE FROM sessions WHERE digest=?')
  const prune = db.prepare('DELETE FROM sessions WHERE expires<=?')
  const save = db.prepare('INSERT OR REPLACE INTO recent VALUES (?,?,?,?)')
  const list = db.prepare(
    'SELECT space, service, role FROM recent WHERE principal=? ORDER BY rowid DESC LIMIT 100',
  )
  return {
    persist(id, did, expires, now) {
      prune.run(now)
      put.run(digest(id), did, expires)
    },
    restore(id, now) {
      return get.get(digest(id), now)
    },
    revoke(id) {
      remove.run(digest(id))
    },
    remember(user, { space, role }, service) {
      save.run(user, space, service, role)
    },
    list(user) {
      return list.all(user)
    },
    close() {
      db.close()
    },
  }
}
