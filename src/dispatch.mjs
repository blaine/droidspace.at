// Commands that need a signed-in account, and the only text a failure may show.
// The CLI and the disposable practice Space share this.
import { explain, reasonOf } from './agent-text.mjs'
import { command, help, UsageError } from './commands.mjs'
import { agree, agreeHelp } from './agree.mjs'
import { archive, help as archiveHelp } from './archive.mjs'
import { archaeology, help as archaeologyHelp } from './archaeology.mjs'
import { help as joinHelp } from './join.mjs'
import { why, help as whyHelp } from './why.mjs'
import { github, help as githubHelp } from './github.mjs'
import { linear, help as linearHelp } from './linear.mjs'
import { notion, help as notionHelp } from './notion.mjs'
import { slack, help as slackHelp } from './slack.mjs'
import { memoryCommand, draftHelp, help as evidenceHelp } from './evidence.mjs'
import { documents, documentsHelp } from './documents.mjs'
import { suggesting } from './suggest.mjs'
import { checkDraft, citedIn } from './draft.mjs'
import { openCitations } from './memory.mjs'
import { followLinks, linkActions } from './links.mjs'
import { appCommand, appsHelp } from './app-command.mjs'
import { catalogCommand, catalogHelp } from './catalog-command.mjs'
import { decide, decisionHelp, handoff, handoffHelp } from './handoff.mjs'
import { withdraw, withdrawHelp } from './withdraw.mjs'
import { minding, reviewed, showAgain, showAgainHelp } from './show-again.mjs'
import { tooMany } from './limit.mjs'
import { loginUsage } from './profile.mjs'
import { knowingLocal, lacks } from './left-out.mjs'
import { named, sharers } from './names.mjs'
import { cutCitations } from './recall.mjs'
import { whatOpens } from './signpost.mjs'
import { codeOf, isRefusal, mayHaveWritten } from './refusal.mjs'
import { readFile, stat } from 'node:fs/promises'
import { resolve as pathTo } from 'node:path'

export const connectors = { linear, notion, slack, github }
export const manual = [
  help,
  joinHelp,
  whyHelp,
  archaeologyHelp,
  archiveHelp,
  linearHelp,
  githubHelp,
  notionHelp,
  slackHelp,
  evidenceHelp,
  documentsHelp,
  handoffHelp,
  catalogHelp,
  appsHelp,
  withdrawHelp,
  agreeHelp,
  showAgainHelp,
].join('\n\n')

// These have a text of their own. Others have their lines of the manual.
const ownHelp = { decision: decisionHelp, alternative: decisionHelp, login: loginUsage }
function helpOf(op) {
  if (Object.hasOwn(ownHelp, op)) return ownHelp[op]
  const found = []
  for (const section of manual.split('\n\n').slice(1)) {
    // A command, or an option, with the lines that go on below it.
    const entries = section.match(/^  \S.*(?:\n {3,}.*)*/gm) ?? []
    const its = entries.filter((entry) => entry.slice(2).split(/\s/, 1)[0] === op)
    if (!its.length) continue
    const options = entries.filter((e) => e.startsWith('  --') && e.includes(op))
    const rest = section.split('\n').filter((line) => /^\S/.test(line))
    const titled = /^\S/.test(section) ? rest.splice(0, 1) : []
    // Project memory comes last in the manual, and its search finds more.
    found.unshift([...titled, ...its, ...options, ...rest].join('\n'))
  }
  if (found.length) return found.join('\n\n')
  const name = JSON.stringify(op.slice(0, 80))
  throw new UsageError(
    `There is no command ${name}. Run droidspace help for a list of all.`,
  )
}
// Their words can be about an option.
const takesWords = ['search', 'evidence', 'recall', 'prior']
/** What to print if the arguments ask for help. Check this before looking for a profile. */
export function helpFor([op, ...args]) {
  const flags = ['-h', '--help']
  if (op === 'help' && args.length && !flags.includes(args[0])) return helpOf(args[0])
  if (!op || op === 'help' || flags.includes(op)) return manual
  const asked =
    flags.includes(args[0]) || (!takesWords.includes(op) && args.at(-1) === '--help')
  return asked ? helpOf(op) : undefined
}

// Help for a command group, if the arguments name none of its commands. Check
// this before looking for a profile.
export function groupHelp([op, name]) {
  const text = op === 'apps' ? appsHelp : op === 'catalog' ? catalogHelp : null
  return text && !text.includes('\n  ' + op + ' ' + name + ' ') ? text : null
}

// Commands that open records, and can name who shared them.
const opening = ['conversation', 'memory', 'open', 'quote', 'read']
// `resolve` looks up a name for a DID, as the console does. Without it, no names.
export async function dispatch(args, account, session, options) {
  const { resolve } = options
  const [op] = args
  const about = ['whoami', 'members'].includes(op) && args.length === 1
  if (session.role === 'agreement' && !about && op !== 'agree')
    throw new UsageError(
      'This sign-in is only for your agreement. Use another --profile for anything else.',
    )
  if (!opening.includes(op) || !args.includes('--names'))
    return await perform(whatOpens(args), account, session, options)
  // Only on request, because the server of each person's domain learns of the lookup.
  const rest = args.filter((arg) => arg !== '--names')
  const answer = await perform(whatOpens(rest), account, session, options)
  return { ...answer, ...(await named(resolve, sharers(answer))) }
}
// Programs repeat these without a person.
const repeated = ['apps', 'catalog', ...Object.keys(connectors)]
async function perform(args, given, session, options) {
  const account = knowingLocal(given, options.lenses)
  if (!repeated.includes(args[0]))
    return await reviewed(args, account, session, options, (args, account) =>
      carryOut(args, account, session, options),
    )
  const mind = minding(account, session, options)
  return await mind.run(() => carryOut(args, mind.account, session, options))
}
async function carryOut(args, account, session, options) {
  const { input, lenses, cwd, stateDir, resolve } = options
  const [op] = args
  const source = Object.hasOwn(connectors, op) ? connectors[op] : undefined
  if (op === 'apps')
    return await appCommand(account, session, args.slice(1), input, undefined, resolve)
  if (op === 'catalog')
    return await catalogCommand(account, session, args.slice(1), input, resolve)
  if (op === 'show-again') return await showAgain(args.slice(1), account, session, options)
  if (op === 'agree') return await agree(args.slice(1), account, session)
  if (op === 'withdraw') return await withdraw(args.slice(1), account, session, resolve)
  if (source) return await source(args.slice(1), account, session)
  const everything = op === 'search' && args[1] !== '--messages'
  if (everything || ['evidence', 'conversation', 'memory', 'quote'].includes(op)) {
    if (account.did !== session.identifier) throw new UsageError('Unexpected account.')
    const { space } = session
    const project = account.open(space)
    return await memoryCommand(project, space, args, await lenses(), suggesting())
  }
  if (op === 'documents') {
    if (args.length > 1) throw new UsageError(documentsHelp)
    if (account.did !== session.identifier) throw new UsageError('Unexpected account.')
    return await documents(account.open(session.space), session.space, await lenses())
  }
  if (op === 'check-draft') {
    if (account.did !== session.identifier) throw new UsageError('Unexpected account.')
    const { space } = session
    const text = await draft(args.slice(1), { input, cwd })
    const read = await openCitations(
      account.open(space),
      space,
      await lenses(),
      citedIn(text),
      cutCitations(text),
    )
    const { found, stands, omitted, incomplete, formerWriters, keptWriters } = read
    const checked = checkDraft(text, found, omitted, stands, lacks(read))
    return {
      untrusted: true,
      ...(incomplete && { incomplete }),
      ...(formerWriters && { formerWriters }),
      ...(keptWriters && { keptWriters }),
      ...checked,
    }
  }
  // Whoever runs an app has to know who can read what it shares.
  const open = op === 'whoami' || (op === 'members' && args.length === 1)
  if (!['writer', 'reader', 'owner', 'handoff'].includes(session.role) && !open)
    throw new UsageError(
      'Use this connector profile for source commands only. It can also list the members.',
    )
  if (linkActions.includes(op)) {
    if (account.did !== session.identifier) throw new UsageError('Unexpected account.')
    return await followLinks(args, account, session.space, await lenses())
  }
  if (op === 'handoff')
    return await handoff(args.slice(1), account, session, { input, lenses, stateDir })
  if (op === 'decision' || op === 'alternative')
    return await decide(args, account, session, { input, lenses, stateDir })
  if (op === 'archaeology')
    return await archaeology(args.slice(1), account, session, { cwd })
  if (op === 'archive') return await archive(args.slice(1), account, session, { cwd })
  if (op === 'why') return await why(args.slice(1), account, session, { cwd, lenses })
  const local = { input, stateDir, cwd, resolve }
  const result = await command(args, account, session, { ...local, keeping: true })
  if (op !== 'brief') return result
  const { untrusted, ...overview } = result
  return { untrusted, beforeSharing, ...overview }
}

const beforeSharing =
  'Before you share or hand over a text that quotes this Space, run droidspace check-draft FILE on the whole text that you will send, with its lists and appendices. It finds citations that were cut short and words that differ from the source.'

// The file stays here. Only the Space is read.
async function draft(args, { input, cwd }) {
  if (args.length > 1 || args[0]?.startsWith('--'))
    throw new UsageError('Use:\n  ' + draftHelp)
  let text
  if (!args.length) text = await input()
  else {
    const file = pathTo(cwd, args[0])
    try {
      const about = await stat(file)
      if (!about.isFile()) throw Error('Not a file')
      if (about.size <= 131072)
        text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(file))
    } catch {
      throw new UsageError("This file can't be read as text: " + args[0])
    }
    if (text === undefined) throw new UsageError('The file exceeds 128 KiB.')
  }
  if (!text.trim()) throw new UsageError('The draft is empty.')
  return text
}

// 2 means that repeating the request unchanged will fail again. After any other
// failure the outcome is unknown, and a write may have been made. A few failures have
// a code of their own. 5 means that a server takes no more requests for now, and that
// nothing was written.
const isLimit = (error) => tooMany(error) && !mayHaveWritten(error)
export const exitCode = (error) =>
  codeOf(error) ?? (isRefusal(error) ? 2 : isLimit(error) ? 5 : 1)
// What a program gets on stdout with exit code 2. stderr is for people. Node and other
// programs write there too, with paths of this computer.
export function refused(error) {
  const reason = exitCode(error) === 2 ? reasonOf(error) : undefined
  return reason && { refused: reason, ...(error.needs && { needs: error.needs }) }
}
// The same for a check that ran and found something. Only a citation that a partial
// read can't open may be fine later.
export function statusOf(answer = {}) {
  const { outcome, problems } = answer
  if (outcome !== 'problems') return 0
  return lacks(answer) && problems.every((p) => p.problem === 'unavailable-citation')
    ? 1
    : 2
}
export { explain }
