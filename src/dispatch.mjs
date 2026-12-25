// Commands that need a signed-in account, and the only text a failure may show.
// The CLI and the disposable practice Space share this.
import { command, help, UsageError } from './commands.mjs'
import { archive, help as archiveHelp } from './archive.mjs'
import { archaeology, help as archaeologyHelp } from './archaeology.mjs'
import { help as joinHelp } from './join.mjs'
import { why, help as whyHelp } from './why.mjs'
import { github, help as githubHelp } from './github.mjs'
import { linear, help as linearHelp } from './linear.mjs'
import { notion, help as notionHelp } from './notion.mjs'
import { slack, help as slackHelp } from './slack.mjs'
import { memoryCommand, draftHelp, help as evidenceHelp } from './evidence.mjs'
import { checkDraft, citedIn } from './draft.mjs'
import { openCitations } from './memory.mjs'
import { followLinks, linkActions } from './links.mjs'
import { appCommand, appsHelp } from './app-command.mjs'
import { catalogCommand, catalogHelp } from './catalog-command.mjs'
import { handoff, handoffHelp } from './handoff.mjs'
import { withdraw, withdrawHelp } from './withdraw.mjs'
import { codeOf, isRefusal } from './refusal.mjs'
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
  handoffHelp,
  catalogHelp,
  appsHelp,
  withdrawHelp,
].join('\n\n')

// Help for a command group, if the arguments name none of its commands. Check
// this before looking for a profile.
export function groupHelp([op, name]) {
  const text = op === 'apps' ? appsHelp : op === 'catalog' ? catalogHelp : null
  return text && !text.includes('\n  ' + op + ' ' + name + ' ') ? text : null
}

// `resolve` looks up a name for a DID, as the console does. Without it, no names.
export async function dispatch(
  args,
  account,
  session,
  { input, lenses, cwd, stateDir, resolve },
) {
  const [op] = args
  const source = Object.hasOwn(connectors, op) ? connectors[op] : undefined
  if (op === 'apps')
    return await appCommand(account, session, args.slice(1), input, undefined, resolve)
  if (op === 'catalog')
    return await catalogCommand(account, session, args.slice(1), input, resolve)
  if (op === 'withdraw') return await withdraw(args.slice(1), account, session, resolve)
  if (source) return await source(args.slice(1), account, session)
  const everything = op === 'search' && args[1] !== '--messages'
  if (everything || ['evidence', 'conversation', 'memory', 'quote'].includes(op)) {
    if (account.did !== session.identifier) throw new UsageError('Unexpected account.')
    const { space } = session
    return await memoryCommand(account.open(space), space, args, await lenses())
  }
  if (op === 'check-draft') {
    if (account.did !== session.identifier) throw new UsageError('Unexpected account.')
    const { space } = session
    const text = await draft(args.slice(1), { input, cwd })
    const { found, omitted } = await openCitations(
      account.open(space),
      space,
      await lenses(),
      citedIn(text),
    )
    return { untrusted: true, ...checkDraft(text, found, omitted) }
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
  if (op === 'archaeology')
    return await archaeology(args.slice(1), account, session, { cwd })
  if (op === 'archive') return await archive(args.slice(1), account, session, { cwd })
  if (op === 'why') return await why(args.slice(1), account, session, { cwd, lenses })
  const result = await command(args, account, session, { input, stateDir, cwd, resolve })
  if (op !== 'brief') return result
  const { untrusted, ...overview } = result
  return { untrusted, beforeSharing, ...overview }
}

const beforeSharing =
  'Before you share or hand over a text that quotes this Space, run droidspace check-draft FILE. It finds citations that were cut short and words that differ from the source.'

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
// a code of their own.
export const exitCode = (error) => codeOf(error) ?? (isRefusal(error) ? 2 : 1)
// The same for a check that ran and found something. Only a citation that a partial
// read can't open may be fine later.
export function statusOf({ outcome, problems, omitted } = {}) {
  if (outcome !== 'problems') return 0
  return omitted && problems.every((p) => p.problem === 'unavailable-citation') ? 1 : 2
}
export { explain } from './agent-text.mjs'
