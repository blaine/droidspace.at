// Agree that others can go on reading what this account shared. For whoever shared here
// before anybody was asked, and for accounts whose other sign-ins can't store an agreement.
import {
  agreedTo,
  agreementText,
  howToAgree,
  leads,
  notAsked,
  rule,
  terms,
  untilAgreed,
} from './agreement.mjs'
import { agreeHere } from './agreement-change.mjs'
import { mayAgree } from './profile.mjs'
import { retryable, UsageError } from './refusal.mjs'

export const agreeHelp = `Agree to what stays readable
  agree                                 Show the text to agree to: what you share here can stay readable
                                        if you are removed or made a reader. Then repeat it with
                                        --approve HASH. Works with a new sign-in as a writer, or with
                                        login HTTPS_PDS SPACE agreement and a separate --profile NAME
  withdraw agreement                    Take your agreement back at any time, with a sign-in that has
                                        the role withdraw:agreement
${rule}`

function check(ok, reason = agreeHelp) {
  if (!ok) throw new UsageError(reason)
}
// This sign-in is for nothing else, and any program of this person could use it.
const signOut = ({ role, profile }) =>
  role === 'agreement'
    ? ` You don't need this sign-in any more. Log out with droidspace --profile ${profile} logout.`
    : ''
const cannot =
  "You can't share here now, or there is no such Space. An agreement would have no effect, so nothing was written."

export async function agree(args, account, session) {
  const { identifier: did, space } = session
  check(account.did === did, 'Unexpected account.')
  const [flag, approval, ...rest] = args
  check(
    !rest.length &&
      (flag === undefined || (flag === '--approve' && /^[0-9a-f]{64}$/.test(approval))),
  )
  const base = { op: 'agree', space, writer: did }
  const mayStore = () =>
    check(
      mayAgree(session),
      `This sign-in can't store your agreement. Use one that can: ${howToAgree(space)}.`,
    )
  const project = account.open(space)
  const found = await agreeHere(project, { did, space }, approval, mayStore)
  const { status, value, items, asked } = found
  check(status !== 'not-asked', notAsked)
  check(status !== 'cannot', cannot)
  check(status !== 'changed', 'The text changed. Read it again.')
  if (status === 'unsure')
    throw retryable(
      new UsageError(
        "The server didn't confirm your agreement. Run droidspace agree again. It says whether it is there.",
      ),
    )
  const about = untilAgreed({ state: status, asked })
  if (status !== 'agreed')
    return {
      ...{ ...base, terms, ...(about && { about }) },
      ...{ lead: leads.agree(items), text: agreementText },
      ...{ rule, items, preview: true, approval: found.approval },
    }
  if (!found.created)
    return {
      ...{ ...base, status, created: false, ...agreedTo(value) },
      notice: 'There is an agreement already, so nothing was written.' + signOut(session),
    }
  return {
    ...{ ...base, status, created: true },
    notice:
      'You agreed. That counts for all sign-ins of this account. To take it back at any time, sign in with the role withdraw:agreement and run droidspace withdraw agreement.' +
      signOut(session),
  }
}
