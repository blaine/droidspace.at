// Somebody whose records are hidden can get write access again. That alone shows nothing. But
// their next write puts them back on the server's list of writers, whatever it is: a share, a
// deletion, an agreement, or taking one back. From then on, everything they shared here before
// is readable again. So the owner and the person read that before they decide, and nothing that
// runs without a person may do it.
import { createHash } from 'node:crypto'
import { noteAbout } from './former.mjs'
import { retryable, UsageError } from './refusal.mjs'

/** For the owner, before giving write access. */
export const ownerWords = {
  hidden:
    "What this account shared here is hidden now. With write access, all of it becomes readable again as soon as this account shares or changes something here, also what you hid on purpose. You can't prevent that while it has write access. To keep it hidden, give read access only. Or, before you give write access, ask the person whose account it is to take back what nobody should read, and to tell you when that is done. Taking something back deletes it, and they can do that without access. Once nothing is left, this text is gone.",
  unknown:
    "We can't check now whether this account shared something here that is hidden. If it did, all of that becomes readable again as soon as this account shares or changes something here. Try again later, or go on.",
}
const hidden = 'What you shared here before is hidden now.'
const everyone = 'readable again for everyone who can read the Space'
const instead =
  'change nothing here, and ask the owner for read access only. After that, you can take back single items or your agreement without making anything readable.'
/** For the person, before a share. */
export const withShare = `${hidden} With this share, all of it becomes ${everyone}. To prevent that, ${instead}`
/** The same before any other change. */
export const withChange = `${hidden} With this change, all of it that is left becomes ${everyone}. To prevent that, ${instead}`
/** The same for a confirmation that itself changes nothing here. */
export const withNext = `${hidden} If you confirm this, the next change with this sign-in makes all of it ${everyone}, also a change that a program makes by itself. To prevent that, don't confirm, ${instead}`
export const rule =
  'Only the person whose account this is can decide this. Show them this text and wait for their answer before you approve.'

/** For the person, if a server doesn't answer. */
export const cannotTell =
  "We can't check now whether this would make something readable again that is hidden now. Try again later."

/**
 * Nothing was written, because it would bring hidden records back and nobody confirmed that.
 * `returning` is what a read says, see `idOf`. `next` says what somebody can do.
 */
export class HiddenReturns extends UsageError {
  // For programs, like the agreement: until then, everything else is refused too.
  needs = 'returning'
  /** @param {{ state: 'hidden' | 'unknown', id?: string }} returning */
  constructor(returning, next = '') {
    super(
      returning.state === 'hidden'
        ? 'Nothing was shared, because what this account shared here before is hidden now. Any change by this account makes all of it readable again for everyone who can read the Space, so the person whose account this is has to decide that first. To keep it hidden, change nothing here, and ask the owner for read access only.' +
            next
        : 'Nothing was shared or changed. ' + cannotTell,
    )
    this.returning = returning
    if (returning.state !== 'hidden') retryable(this)
  }
}

/**
 * For the owner, what became of the records of somebody: `hidden`, or `kept` if the owner's
 * note shows something. Undefined if nothing by them is hidden. `rows` are the owner's records,
 * `active` is who the server lists as a writer, and `removed` who has lost that. It is `unknown`
 * without that list.
 */
export function past(space, { rows, active, removed }, person) {
  if (!active) return 'unknown'
  if (active.includes(person)) return
  // A server may forget a removal, and the note stays.
  const note = noteAbout(space, rows, person)
  if (note) return note.shown ? 'kept' : 'hidden'
  return removed.has(person) ? 'hidden' : undefined
}
/**
 * Names one return, for a confirmation that counts for no other one. A server can give two
 * removals the same revision, or none at all, so the readers are in it too.
 */
export function idOf(space, { rows, removed, members }, person) {
  const { cid = '' } = noteAbout(space, rows, person) ?? {}
  const readers = members.filter((m) => m.read).map((m) => m.did)
  const parts = [space, person, removed.get(person) ?? '', cid, readers.sort()]
  return createHash('sha256')
    .update(JSON.stringify(['returning', ...parts]))
    .digest('hex')
    .slice(0, 32)
}
// The Space's server hears of a first write a little later than the writer's own server has it.
// Until then, that account looks like one whose removal the server forgot.
const lag = 10 * 60000
const digits = '234567abcdefghijklmnopqrstuvwxyz'
/** Whether this revision of a repository, which has its time in it, is that new. */
export function justWritten(rev, now = Date.now()) {
  const at = [...String(rev).slice(0, 11)].reduce((n, c) => n * 32 + digits.indexOf(c), 0)
  return /^[2-7a-z]{13}$/.test(rev) && Math.abs(now - at / 1000) < lag
}
/** Whether a sign-in is only for a program that shares by itself. */
export const isProgram = (role) => /^(?:worker|source):/.test(role)
/** Before the preview of whatever a program can repeat, which approves it by itself. */
export function requireNoReturn({ returning } = {}) {
  if (returning) throw new HiddenReturns(returning)
}
/** Before any write. `confirmed` is the ID of the return whose text the person has read. */
export function requireConfirmed(returning, confirmed = undefined) {
  if (returning && (!returning.id || returning.id !== confirmed))
    throw new HiddenReturns(returning)
}
