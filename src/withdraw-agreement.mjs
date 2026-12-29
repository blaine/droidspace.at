// The command that takes back the agreement that others can go on reading what this account
// shared. agreement-change.mjs does it.
import { ruleBack } from './agreement.mjs'
import { takeBackHere, takenBack } from './agreement-change.mjs'
import { retryable, UsageError } from './refusal.mjs'
import { signOut } from './withdraw-reports.mjs'

export const agreementRole = 'withdraw:agreement'
const command = 'droidspace withdraw agreement'
const uncertain = {
  unsure: `The server didn't confirm this, so your agreement may still be there. Run ${command} again. It says whether it is.`,
  unchecked: `This was sent, but it can't be checked now. Run ${command} again.`,
  'still-there': `Your agreement is still there. Run ${command} again.`,
}

function check(ok, reason) {
  if (!ok) throw new UsageError(reason)
}

export async function withdrawAgreement(args, account, session) {
  const { identifier: did, space, role } = session
  const [flag, approval, ...rest] = args
  check(
    !rest.length &&
      (flag === undefined || (flag === '--approve' && /^[0-9a-f]{64}$/.test(approval))),
    `Run ${command}, review the preview, and repeat it with --approve HASH.`,
  )
  check(
    role === agreementRole,
    `Only a sign-in with the role ${agreementRole} can take back your agreement, and it can do nothing else.`,
  )
  const base = { op: 'withdraw agreement', space, writer: did }
  const found = await takeBackHere(account.open(space), { did, space }, approval)
  const { status, sharing, value, mappings } = found
  check(status !== 'changed', 'What this would do has changed. Review it again.')
  if (Object.hasOwn(uncertain, status)) throw retryable(new UsageError(uncertain[status]))
  if (status === 'none')
    return {
      ...{ ...base, status: 'nothing-left' },
      notice:
        (sharing
          ? 'You have no agreement here now, so there is nothing to take back.'
          : 'You have no agreement here now, so what you shared here is hidden. There is nothing to take back except single items.') +
        signOut(session),
    }
  if (status === 'agreed')
    return {
      ...base,
      agreedAt: value?.createdAt,
      canShare: sharing,
      ...(mappings.length && { mappings }),
      preview: true,
      approval: found.approval,
      notice: found.notice.map(({ text }) => text).join(' '),
      rule: ruleBack,
    }
  return {
    ...{ ...base, status, at: new Date().toISOString() },
    notice: takenBack(sharing) + signOut(session),
  }
}
