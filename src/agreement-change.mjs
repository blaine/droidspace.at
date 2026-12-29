// Agree that what somebody shared can stay readable, and take that back: what the command line
// and the console do for it. Each answer has a status, and never says what to run or to press
// next, because that isn't the same in both.
import { agreementText, terms } from './agreement.mjs'
import { catalog, catalogNames, hash } from './catalog.mjs'
import { agreementKey } from './former.mjs'
import { agreement, releaseCollection } from './namespace.mjs'
import { countShared, look } from './own-shares.mjs'
import { UsageError } from './refusal.mjs'
import { hasNoAccess, publicationOperation } from './transport.mjs'

// Each part is a paragraph where there is room. What can't be undone stands alone.
const text = (text) => ({ text })
const canShare = [
  text(
    "If you take it back, nothing disappears now. Once you are removed or made a reader, everything you shared here will be hidden. Until you agree again, you can't share anything new here, and automatic sharing in bb is paused. To take back only single items, leave your agreement as it is.",
  ),
]
const canNot = [
  text(
    'If you do this, everything you shared here will be hidden from everyone. An open page may show it a little longer.',
  ),
  { text: "You can't undo this yourself.", strong: true },
  text(
    'But if the owner lets you share here again, all of it becomes readable again as soon as you share or change something here.',
  ),
  text(
    'Nothing is deleted: it stays with your account. To delete something, take back that item. Copies that people made stay.',
  ),
]
const kinds = (names) =>
  (names.length === 1 ? 'the kind ' : 'the kinds ') + names.join(', ')
const mapped = (names, chosen) =>
  `You also described how records of ${kinds(names)} are read. ` +
  (chosen
    ? 'The owner chose that, so people will no longer be able to read those, also those that others shared.'
    : 'If the owner chose that, people will no longer be able to read those, also those that others shared.')
/** What to say once it is gone. */
export const takenBack = (sharing) =>
  (sharing
    ? "Your agreement is gone. Nothing disappeared. You can't share anything new here until you agree again."
    : 'Your agreement is gone, and everything you shared here is hidden from everyone.') +
  ' A small record stays. It says only that this account has agreed here once, and when.'

const writes = (members, did) => members.some((m) => m.did === did && m.write)
/** Whether this account can share here now. Only a clear answer without access means no. */
export async function sharesHere(project, did) {
  try {
    return writes(await project.members(), did)
  } catch (error) {
    if (!hasNoAccess(error)) throw error
    return false
  }
}

/**
 * `not-asked`, `cannot` for whoever can't share here now, `agreed`, or `needed` and `before`
 * with what a preview needs. `returning` is there if this brings hidden records back, and then
 * the project has to know that the person has read that. With an approval, it agrees: `agreed`, `changed` if the text did,
 * or `unsure` without an answer by the server. `mayStore` can refuse a sign-in before that.
 */
export async function agreeHere(project, { did, space }, approval, mayStore = () => {}) {
  const { state, value, asked } = await project.ownAgreement()
  if (state === 'not-asked' || state === 'agreed') return { status: state, value }
  mayStore()
  const cannot = { status: 'cannot', state, asked }
  if (!(await sharesHere(project, did))) return cannot
  const expected = hash(['agree', space, did, terms, agreementText])
  if (!approval) {
    const { items, returning } = await countShared(project, did, space)
    return { status: state, asked, items, returning, approval: expected }
  }
  if (approval !== expected) return { status: 'changed' }
  try {
    if (await project.agree()) return { status: 'agreed', created: true }
  } catch (error) {
    if (hasNoAccess(error)) return cannot
    if (publicationOperation(error) !== 'applyWrites') throw error
    return { status: 'unsure' }
  }
  return { status: 'agreed', value: (await project.ownAgreement()).value }
}

/**
 * Nothing is deleted but that one record. It works without access, from the account's own
 * server, and no other member's server can hold it up. Without an answer by the Space's own,
 * it says so. `none` if there is no agreement, and `agreed` with what a preview needs. With an
 * approval: `withdrawn`, `changed` if it would do something else now, `unsure` without an answer
 * by the server, `unchecked`, or `still-there`.
 */
export async function takeBackHere(project, { did, space }, approval) {
  const { result, members, select } = await look(project, space)
  const { withoutAccess = false, returning } = result
  const sharing = writes(members, did)
  const rows = await project.ownRows([agreement, releaseCollection])
  const own = (rows) =>
    rows.find(
      ({ ref: { collection, rkey } }) => collection === agreement && rkey === agreementKey,
    )
  const found = own(rows)
  if (!found) return { status: 'none', sharing }
  // Which of this account's mappings the owner uses. Without access, nobody can tell.
  const names = (found) => [...new Set(found.map((row) => row.collection))].sort()
  const about = withoutAccess
    ? names([...catalog(space, rows).releases.values()])
    : names(
        [...catalog(space, select(catalogNames)).heads.values()].filter(
          (head) => head.enabled && head.publisher === did,
        ),
      )
  const cid = String(found.ref.cid)
  const expected = hash(['withdraw agreement', space, did, cid, sharing, about])
  const mappings = sharing ? [] : about
  if (!approval)
    return {
      ...{ status: 'agreed', sharing, value: found.value, mappings, returning },
      approval: expected,
      notice: [
        ...(sharing ? canShare : canNot),
        ...(mappings.length ? [text(mapped(mappings, !withoutAccess))] : []),
      ],
    }
  const changed = { status: 'changed' }
  if (approval !== expected) return changed
  let moved = false
  try {
    const allowed = (members) => {
      moved = writes(members, did) !== sharing
      if (moved) throw new UsageError('What this account can do here has changed.')
      return true
    }
    const refused = withoutAccess
    await project.withdraw(agreement, [agreementKey], allowed, undefined, { refused })
  } catch (error) {
    // Removed after the review. Then nothing was sent.
    if (moved || hasNoAccess(error)) return changed
    if (publicationOperation(error) !== 'applyWrites') throw error
    return { status: 'unsure' }
  }
  const now = await project.ownRows([agreement]).catch(() => null)
  if (!now) return { status: 'unchecked' }
  return own(now) ? { status: 'still-there' } : { status: 'withdrawn', sharing }
}
