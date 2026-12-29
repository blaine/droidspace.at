// What people agree to before they share: that others can go on reading it if they are
// removed or made a reader. It is one record in their own repository, and they can take it
// back at any time. src/former.mjs reads it as every reader does. This file is for the account
// itself: whether it has to agree, and to which words.
import { createHash } from 'node:crypto'
import { agreementKey } from './former.mjs'
import { agreement } from './namespace.mjs'
import { UsageError } from './refusal.mjs'
import { rowPath } from './room.mjs'

// Says that this account has agreed once. It stays when the agreement is taken back. Without
// it, that would look the same as sharing from before anybody was asked. Readers ignore it.
export const askedKey = 'asked'

// If the meaning of the text changes, `terms` has to rise.
export const terms = 1
export const agreementText = `If you are removed from this Space or made a reader, everything you shared here can stay readable, also what you shared before you agreed. Everyone who can read the Space can read it, also people who join later. The owner can hide it at that moment or later: all of it, not single items.

You can take back single items at any time, which deletes them. You can also take back your agreement at any time. Both also work when you can no longer share here.

If you take back your agreement while you can still share here, nothing disappears yet, but everything you shared is hidden once you can no longer share here. If you take it back after that, everything is hidden immediately. People can keep copies.`
export const rule =
  'Only the person whose account this is can agree. Show them this text and wait for their answer before you approve.'
/** The same for taking it back, which can hide everything that this person shared. */
export const ruleBack =
  'Only the person whose account this is can decide this. Show them this notice and wait for their answer before you approve.'
const day = (at) =>
  new Date(at).toLocaleDateString('en-GB', {
    ...{ day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' },
  })
export const leads = {
  share: 'With this share, you also agree to this:',
  agree: (items) =>
    !items
      ? 'If you agree, this applies:'
      : `If you agree, this also covers the ${items === 1 ? 'item' : items + ' items'} that you have already shared here:`,
  agreed: (at) => `You agreed to this on ${day(at)}:`,
}

/**
 * Whether an account has to agree before it shares, by the rows of its whole repository:
 * `agreed`, `needed`, or `before` if it shared here before anybody was asked. A record that
 * this version can't read counts as an agreement, because a later version may have written it.
 */
export function agreementState(rows) {
  const has = (rkey) => rows.has(rowPath({ collection: agreement, rkey }))
  if (has(agreementKey)) return 'agreed'
  return has(askedKey) || !rows.size ? 'needed' : 'before'
}
/** What to write to agree, the agreement last. */
export function agreeing(space, { asked }, createdAt) {
  const base = { $type: agreement, space }
  const row = (rkey, value) => ({ collection: agreement, rkey, value })
  return [
    ...(asked ? [] : [row(askedKey, { ...base, createdAt })]),
    row(agreementKey, { ...base, terms, createdAt }),
  ]
}
/** What there is to say about an agreement that is there. */
export const agreedTo = ({ terms: to, createdAt } = {}) =>
  to === terms && Number.isFinite(Date.parse(createdAt))
    ? { lead: leads.agreed(createdAt), text: agreementText }
    : {
        lead: "You agreed with another version of Droidspace. This version can't show the text that you agreed to.",
      }

/** For an account in the state `not-asked`. */
export const notAsked =
  "You don't have to agree here, because you own this Space, or because it was made with an early version of Droidspace that keeps nothing readable after a removal."
/** For somebody who can share here, what holds until they agree. New accounts need no such words. */
export function untilAgreed({ state, asked }) {
  if (state === 'before')
    return "You haven't agreed to this. If you are removed or made a reader now, everything you shared here will be hidden."
  if (state === 'needed' && asked)
    return "You took back your agreement. You can't share anything new here until you agree again."
}
/** The commands with which any account can agree, whatever its other sign-ins may do. */
export const howToAgree = (space) =>
  `droidspace --profile agree login HTTPS_PDS ${space} agreement, and then droidspace --profile agree agree`
/** The page of a console on which anybody can agree, and take it back. `first` is chosen there. */
export const agreementPage = (origin, space, first = 'agreement') =>
  `${origin}/#${first}=${encodeURIComponent(space)}`
/** Nothing may be shared until this account agrees. Nothing was sent. */
export class AgreementNeeded extends UsageError {
  // For programs: until then, everything else that this account shares is refused too.
  needs = 'agreement'
  constructor(space) {
    super(
      `Nothing was shared, because this account first has to agree to what stays readable if it is removed or made a reader. Only the person whose account this is can do that, with a sign-in only for that: ${howToAgree(space)}. That counts for all sign-ins of this account.`,
    )
  }
}

/** The state that a read found or, if it can't tell, what the account's own server says. */
export const standingOf = async (project, { agreement: found }) =>
  found === 'unknown' ? (await project.ownAgreement()).state : found
/** Before a preview of whatever can't take the agreement along. */
export async function requireAgreement(project, result, space) {
  if ((await standingOf(project, result)) === 'needed') throw new AgreementNeeded(space)
}

const digest = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex')
/**
 * What the preview of a share adds, and which approvals count for it. `approval` is that of
 * the share alone. Keys of records come from that one, or a repeat would share it twice.
 * With `there`, it is already shared, so nothing is written. `earlier` is what the approval
 * was before that, if it has changed since. It still counts if it covered the agreement.
 */
export async function reviewAgreement(project, view, share) {
  const { space, mayAgree = false, approval, there = false, earlier } = share
  const needed = !there && (await standingOf(project, view)) === 'needed'
  if (needed && !mayAgree) throw new AgreementNeeded(space)
  const withText = (approval) =>
    digest(['droidspace-agreement-v1', approval, terms, agreementText])
  const both = withText(approval)
  const counts = [both, ...(needed ? [] : [approval])]
  if (earlier) counts.push(withText(earlier))
  return {
    preview: {
      ...(needed && {
        agreement: { terms, lead: leads.share, text: agreementText, rule },
      }),
      approval: needed ? both : approval,
    },
    // The first answer can get lost, and somebody can agree on another device. Then the
    // approval of the share with the agreement still counts, although nothing is needed now.
    accepts: (given) => counts.includes(given),
    agrees: (given) => mayAgree && given === both,
  }
}
