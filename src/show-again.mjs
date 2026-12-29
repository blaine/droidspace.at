// Whoever got write access back reads what their next change makes readable again, before that
// change. For somebody who reviews each change, its own preview says it. Programs only repeat
// what they were told once, so they stop until the person has said yes here. That is kept on
// this computer, for this sign-in and this one return.
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hash } from './catalog.mjs'
import { HiddenReturns, rule, withChange, withNext, withShare } from './coming-back.mjs'
import { UsageError } from './refusal.mjs'

export const showAgainHelp = `  show-again                            After you got write access back: preview making what you
                                        shared here before readable again. Programs that share by
                                        themselves wait for this`

const file = (stateDir) => join(stateDir, 'show-again.json')
function noted(stateDir) {
  try {
    const { id } = JSON.parse(readFileSync(file(stateDir), 'utf8'))
    return typeof id === 'string' ? id : undefined
  } catch {
    // None, or one that nobody can read. Then it is asked again.
  }
}
function note(stateDir, id) {
  mkdirSync(stateDir, { recursive: true, mode: 0o700 })
  const next = file(stateDir) + '.next'
  writeFileSync(next, JSON.stringify({ id }) + '\n', { mode: 0o600 })
  chmodSync(next, 0o600)
  renameSync(next, file(stateDir))
}
// With the command that this sign-in needs.
const told = ({ profile }, error) =>
  error instanceof HiddenReturns
    ? new HiddenReturns(
        error.returning,
        ` To go on: droidspace --profile ${profile} show-again`,
      )
    : error

/**
 * For everything that one command does. The account's writes can bring back what the person has
 * confirmed: with `show-again` before, or with `id`, from the approval of this command. `seen`
 * tells what its reads say of that. A refusal names the command that helps.
 */
export function minding(account, session, { stateDir, id }, forProgram = true) {
  let last
  const see = (result) => ((last = result?.returning), result)
  const open = (...at) => {
    const project = account.open(...at)
    // Fixtures of the tests have no such thing.
    project.confirmReturn?.(id ?? (stateDir && noted(stateDir)), forProgram)
    const reading =
      (name) =>
      async (...args) => {
        const found = await project[name](...args)
        see(name === 'snapshot' ? found : found.result)
        return found
      }
    const names = ['snapshot', 'snapshotWithMembers', 'snapshotWithCollections']
    const reads = names.filter((name) => project[name]).map((name) => [name, reading(name)])
    return { ...project, ...Object.fromEntries(reads) }
  }
  return {
    account: { ...account, open },
    seen: () => last,
    async run(work) {
      try {
        return await work()
      } catch (error) {
        throw told(session, error)
      }
    },
  }
}

const both = /^([0-9a-f]{64})-([0-9a-f]{32})$/
// These preview something else than a change of the Space.
const local = ['archive', 'include', 'show-again']
/**
 * The same for a command that a person reviews. If it brings something back, its preview says
 * that first, and only the approval of that preview counts. Never for what programs repeat,
 * since they approve whatever a preview gives them.
 */
export async function reviewed(args, account, session, options, run) {
  const [op] = args
  const [, approval, id] =
    (!local.includes(op) && args.at(-2) === '--approve' && both.exec(args.at(-1))) || []
  const mind = minding(account, session, { ...options, id }, false)
  const given = id ? [...args.slice(0, -1), approval] : args
  const answer = await mind.run(() => run(given, mind.account))
  const returning = mind.seen()
  if (!answer?.preview || !returning || local.includes(op)) return answer
  if (!returning.id) throw new HiddenReturns(returning)
  const about = ['agree', 'withdraw'].includes(op) ? withChange : withShare
  return {
    comesBack: { about, rule },
    ...answer,
    approval: answer.approval + '-' + returning.id,
  }
}

function check(ok, reason) {
  if (!ok) throw new UsageError(reason)
}
export async function showAgain(args, account, session, { stateDir }) {
  const { identifier: did, space } = session
  check(account.did === did, 'Unexpected account.')
  const [flag, approval, ...rest] = args
  check(
    !rest.length &&
      (flag === undefined || (flag === '--approve' && /^[0-9a-f]{64}$/.test(approval))),
    'Use:\n' + showAgainHelp,
  )
  const project = account.open(space)
  const base = { op: 'show-again', space, writer: did }
  const returning = await project.returning()
  if (!returning)
    return {
      ...{ ...base, waiting: false },
      notice:
        'Nothing was changed. Nothing that you shared here is waiting to become readable again.',
    }
  if (!returning.id) throw new HiddenReturns(returning)
  const expected = hash(['show-again', space, did, returning.id])
  if (!approval) {
    const readers = (await project.members()).filter((m) => m.read).map((m) => m.did)
    return {
      ...{ ...base, waiting: true, about: withNext, rule, readers: readers.sort() },
      ...{ preview: true, approval: expected },
      notice: 'This changes nothing in the Space.',
    }
  }
  check(
    approval === expected,
    'Nothing was confirmed, because what this is about has changed, or who can read it. Review it again.',
  )
  note(stateDir, returning.id)
  return {
    ...{ ...base, confirmed: true },
    notice:
      'Confirmed for this sign-in on this computer. Nothing is readable again yet. That happens with its next change here.',
  }
}
