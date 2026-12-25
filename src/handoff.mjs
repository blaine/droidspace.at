// A handoff is an ordinary observation whose text carries passage citations.
// Publishing and checking both resolve every citation against the Space.
import { requirePublisher, UsageError } from './commands.mjs'
import { isRefusal, retryable } from './refusal.mjs'
import { runAction } from './collaboration.mjs'
import { bindProject } from './client.mjs'
import { memoryCommand } from './evidence.mjs'
import { cited, citedLimit as limit } from './memory.mjs'

export const handoffHelp = `Handoffs
  handoff THREAD [MESSAGE...]        Preview a handoff from stdin. Cite evidence as dsc1_...
  handoff --new TITLE [MESSAGE...]   The same, in a conversation that it opens
  handoff check MESSAGE              Resolve every citation in a handoff
Run check-draft on the text first. State the result, the evidence, the open question and the next action.`

const gone = 'unavailable-or-changed'

async function resolve(project, space, citations, lenses, gaps = []) {
  const evidence = []
  for (const citation of citations) {
    let found
    try {
      found = await memoryCommand(project, space, ['quote', citation], lenses)
    } catch (error) {
      // Only an unresolved citation is a gap. Lost access must stay an error.
      if (!(error instanceof UsageError)) throw error
      gaps.push(error)
      evidence.push({ citation, status: gone })
      continue
    }
    const { resource, passage, heldBack } = found
    const { id, ref, source, title, messageId, gitLinkIds } = resource
    evidence.push({
      citation,
      // The words are there, but the owner's choice doesn't let anyone read them.
      status: heldBack ? found.status : 'verified',
      id,
      ref,
      source,
      title,
      writer: ref.repo,
      ...(heldBack
        ? { heldBack, about: found.about }
        : {
            authorId: passage.authorId,
            ...(passage.author && {
              author: 'Not recorded. writer shared this copy and may not have written it.',
            }),
            text: passage.text,
          }),
      messageId,
      gitLinkIds,
      ...(resource.observation && { observation: resource.observation }),
      ...(resource.followups && { followups: resource.followups }),
    })
  }
  return evidence
}

export async function handoff(args, account, session, { input, lenses, stateDir }) {
  const { space, role } = session
  const project = bindProject(account, space)
  const memory = account.open(space)
  if (args[0] === 'check') {
    if (args.length !== 2) throw new UsageError(handoffHelp)
    const { item } = await runAction(['read', args[1]], project, { stateDir })
    if (item.kind === 'thread' || item.kind === 'gitLink')
      throw new UsageError('Choose a message.')
    const { id, ref, revision, createdAt, text } = item
    const citations = cited(text)
    return {
      untrusted: true,
      space,
      id,
      ref: { ...ref, cid: revision },
      writer: ref.repo,
      createdAt,
      text,
      evidence: await resolve(memory, space, citations.slice(0, limit), await lenses()),
      omitted: Math.max(0, citations.length - limit),
    }
  }
  if (!args.length) throw new UsageError(handoffHelp)
  if (role !== 'handoff' || args[0] === '--new') requirePublisher(role)
  const approval = args.at(-2) === '--approve' ? args.slice(-2) : []
  const rest = args.slice(0, args.length - approval.length)
  const opening = rest[0] === '--new' ? (rest.splice(0, 2)[1] ?? '') : undefined
  if (opening !== undefined && (!opening.trim() || Buffer.byteLength(opening) > 300))
    throw new UsageError('Give the conversation a title of up to 300 bytes after --new.')
  const thread = opening === undefined ? [rest.shift()] : []
  const text = await input()
  const citations = cited(text)
  if (!citations.length)
    throw new UsageError('Cite at least one passage as dsc1_... in the handoff text.')
  if (citations.length > limit)
    throw new UsageError('Use at most ' + limit + ' citations in one handoff.')
  const gaps = []
  const evidence = await resolve(memory, space, citations, await lenses(), gaps)
  const missing = evidence.find((e) => e.status === gone)
  if (missing) {
    const error = new UsageError(
      'Citation does not resolve: ' +
        missing.citation +
        '. Search again and cite the result.',
    )
    throw gaps.every(isRefusal) ? error : retryable(error)
  }
  // Link the messages behind the evidence, so readers can walk the thread too.
  const linked = evidence.map((e) => e.messageId).filter(Boolean)
  const messages = [...new Set([...rest, ...linked])]
  const result = await runAction(
    ['observation', ...thread, ...messages, ...approval],
    project,
    {
      opening,
      uncited: true,
      input: async () => text,
      stateDir,
    },
  )
  if (!result.preview) return result
  const notice =
    'This opens a new conversation. All Space readers can read it, including readers who join later.'
  return { ...result, evidence, ...(opening && { notice }) }
}
