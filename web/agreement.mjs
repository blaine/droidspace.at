// The console's page "What stays when you can no longer share". Whoever has no command line
// agrees there that what they shared can stay readable, and takes that back. It works with one
// sign-in for exactly one of the two, also without access to the Space, and it only says what
// is true of this account.
import { agreedTo, agreementText, leads, notAsked, untilAgreed } from '../src/agreement.mjs'
import { HiddenReturns, withChange } from '../src/coming-back.mjs'
import { agreeHere, sharesHere, takeBackHere, takenBack } from '../src/agreement-change.mjs'

export const agreementRoles = ['agreement', 'withdraw:agreement']
export const isAgreementRole = (role) => agreementRoles.includes(role)

/**
 * Where this account stands. With an `approval` if this sign-in can do something about it. Then
 * the rest is the preview of that.
 */
export async function standing(project, { did, space, role }) {
  const who = { did, space }
  const agreeing = role === 'agreement'
  const found = await (agreeing ? agreeHere : takeBackHere)(project, who)
  const { status, value, items, notice, returning } = found
  if (returning && !returning.id) throw new HiddenReturns(returning)
  // Only the approval of a page that said it lets this bring hidden records back.
  const approval =
    found.approval && [found.approval, returning?.id].filter(Boolean).join('-')
  const comesBack = returning && { comesBack: withChange }
  let { sharing = true, state = status, asked = false } = found
  if (status === 'none') ({ state, asked } = await project.ownAgreement())
  if (status === 'cannot') sharing = false
  if (agreeing && status === 'agreed') sharing = await sharesHere(project, did)
  if (state === 'not-asked') return { state, about: notAsked }
  if (state === 'agreed')
    return {
      ...{ state, sharing, ...agreedTo(value) },
      ...(approval && { ...comesBack, notice, approval }),
    }
  const about = sharing && untilAgreed({ state, asked })
  return {
    ...{ state, sharing, asked: !!asked, ...(about && { about }) },
    ...(approval && {
      ...{ ...comesBack, lead: leads.agree(items), text: agreementText, approval },
    }),
  }
}

/** What became of an approval, or nothing if it no longer fits. `unsure` without an answer. */
export async function change(project, who, approval) {
  const [agreed, returns] = approval.split('-')
  if (returns) project.confirmReturn(returns)
  try {
    return await done(project, who, agreed)
  } catch (error) {
    if (error instanceof HiddenReturns) return
    throw error
  }
}
async function done(project, { did, space, role }, approval) {
  if (role !== 'agreement') {
    const { status, sharing } = await takeBackHere(project, { did, space }, approval)
    if (status === 'withdrawn')
      return { state: status, sharing, notice: takenBack(sharing) }
    return ['changed', 'none'].includes(status) ? undefined : { unsure: true }
  }
  const { status, value } = await agreeHere(project, { did, space }, approval)
  if (status === 'unsure') return { unsure: true }
  if (status !== 'agreed') return
  // It is there. If its date can't be read now, the page says it without one.
  const now =
    value ??
    (await project.ownAgreement().then(
      (found) => found.value,
      () => undefined,
    ))
  const said = now ? agreedTo(now) : { lead: 'You agreed to this:', text: agreementText }
  return { state: status, sharing: true, ...said }
}
