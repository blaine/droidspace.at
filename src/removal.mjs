// What becomes of the records of an account when the owner takes away its write access: they
// stay readable, or they are hidden. The owner's note about that and the list of members
// can't change in one write, so the order here has to be safe at every point. Whatever fails,
// the owner can always remove somebody.
import { words } from './before-removal.mjs'
import { formerNote, hidingRow, listOf, noteAbout } from './former.mjs'
import { retryable, UsageError } from './refusal.mjs'

// Another try gets the same answer, so the owner has to review the change again.
const final = ['no-agreement', 'too-large', 'sign-in', 'changed']
/**
 * A change that didn't end as approved. `state` says how far it came. The message is for the
 * command line, which can add `more`, and `page` for a page.
 */
export class Unfinished extends UsageError {
  constructor(state, more = '') {
    const text = words.outcome[state]
    const say = (now) => (typeof text === 'function' ? text(now) : text)
    super(say('use --hide-all') + more)
    this.state = state
    this.page = say('choose “Hide everything”')
    if (!final.includes(state)) retryable(this)
  }
}

/**
 * What a removal does with the records, by the owner's own records in `look`. `hides` is the
 * owner's choice to hide everything, and `keeps` says whether this sign-in can store a list.
 * `records` is undefined if there is nothing to decide. This writes nothing.
 * @returns {Promise<{ records?: 'keep'|'hide', reason?: string, rows?: object[],
 *   older?: boolean, atOnce?: boolean }>}
 */
export async function planned(project, look, person, { hides = false, keeps = false }) {
  const { space } = project
  const { active, rows } = look
  const note = noteAbout(space, rows, person)
  const listed = active?.has(person)
  if (active && !listed && !note) return {}
  const earlier = note?.shown && (await listOf(space, note.shown, rows))
  const hide = (reason) => {
    // A list from an earlier removal that this sign-in can't replace.
    const older = !!earlier && !keeps
    return {
      records: 'hide',
      reason: older ? 'older' : reason,
      // If nobody knows whether this account has shared, a note that nothing needs would
      // count it among those who have.
      rows: note?.hides || !keeps || !(active || note) ? [] : [hidingRow(space, person)],
      older,
      // A note has no effect while the server lists the account as one that shares.
      atOnce: !listed,
    }
  }
  if (hides) return hide()
  // It got access again and hasn't shared since. A new list would let in what it added
  // while it had none.
  if (active && !listed) return earlier ? { records: 'keep', rows: [] } : hide()
  // This asks the owner's server too. If that fails, it is no reason to stop a removal.
  const { rows: list, reason } = await project
    .keepable(person, rows)
    .catch(() => ({ reason: 'unknown' }))
  if (['unreadable', 'no-agreement'].includes(reason)) return hide(reason)
  if (!keeps) return hide('sign-in')
  if (!list) return hide(reason)
  // Perhaps it got access again without sharing since, so there is no new list. Trying again
  // can help here, and not with any reason above.
  return active ? { records: 'keep', rows: list } : hide('unknown')
}

/**
 * Does what was approved. `takeAway` removes the access, and `access` is what is left then.
 * It gives what became of the records, or throws an Unfinished.
 */
export async function carryOut(project, look, person, plan, { takeAway, access }) {
  const { records, rows, atOnce } = plan
  const store = () =>
    project.store(rows).then(
      () => true,
      () => false,
    )
  // The list comes first. As long as the account can share, it has no effect. The other way
  // round, what it adds without access could get on the list.
  let stored = await store()
  if (!stored && records === 'keep') throw new Unfinished('not-stored')
  const error = await takeAway().then(
    () => undefined,
    (error) => error ?? Error('No answer'),
  )
  // Hiding never keeps anybody in the Space, so it goes on without the note and tries again.
  stored ||= await store()
  const members = await project.members().catch(() => undefined)
  const member = members?.find((m) => m.did === person)
  if (member?.write) throw new Unfinished(atOnce && rows.length ? 'still-hidden' : 'still')
  const gone = access === 'none' ? !member : member?.read
  if (members ? !gone : error) throw new Unfinished('unknown')
  if (plan.older) throw new Unfinished('older')
  if (!stored) {
    // An answer can get lost, so the note may be there.
    const { rows: now } = await project.standing().catch(() => look)
    if (noteAbout(project.space, now, person)?.shown) throw new Unfinished('older')
  }
  if (records !== 'keep') return 'hidden'
  return rows.length ? 'kept' : 'kept-before'
}

/** Hiding what is still readable of an account that lost its write access earlier. */
export async function hideLater(project, person) {
  const written = await project.store([hidingRow(project.space, person)]).then(
    () => true,
    () => false,
  )
  if (written) return
  const now = await project.standing().catch(() => undefined)
  if (!now) throw new Unfinished('hiding-unknown')
  if (!noteAbout(project.space, now.rows, person)?.hides) throw new Unfinished('not-hidden')
}

/** Everybody who shared here and can't any more, for the owner. */
export function formerOf(space, { members, removed, rows }) {
  const writes = new Set(members.filter((m) => m.write).map((m) => m.did))
  const people = new Set(removed.keys())
  for (const { collection, record } of rows.values())
    if (collection === formerNote) people.add(record?.person)
  return [...people]
    .filter((did) => did && !writes.has(did))
    .sort()
    .map((did) => {
      const note = noteAbout(space, rows, did)
      return { did, records: note && !note.hides ? 'readable' : 'hidden' }
    })
}
