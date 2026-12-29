// A handoff is an ordinary observation whose text carries passage citations.
// Publishing and checking both resolve every citation against the Space.
import { mayAgree } from './profile.mjs'
import { requirePublisher, UsageError } from './commands.mjs'
import { outOfReach, withKept } from './left-out.mjs'
import { runAction } from './collaboration.mjs'
import { bindProject } from './client.mjs'
import { quotes } from './evidence.mjs'
import { cited, citedLimit as limit, dated, writer } from './memory.mjs'
import { namedIn, offered } from './named.mjs'
import { refuseSecrets } from './secrets.mjs'
import { cutCitations, unnamed } from './recall.mjs'
import { isId, open as openRecord } from './signpost.mjs'
import { refuseTooLong } from './text-size.mjs'

export const handoffHelp = `Handoffs
  handoff THREAD [MESSAGE...]        Preview a handoff from stdin. Cite evidence as dsc1_...
  handoff --new TITLE [MESSAGE...]   The same, in a conversation that it opens
  handoff check MESSAGE              Resolve every citation in a handoff
Run check-draft on the whole text first, with its lists. State the result, the evidence, the open question and the next action.`

export const decisionHelp = `Decisions
  decision THREAD [MESSAGE...]       Preview a decision from stdin. Cite evidence as dsc1_...
  decision --new TITLE [MESSAGE...]  The same, in a conversation that it opens
  alternative takes the same arguments.
The text comes from stdin, such as < FILE, and not as an argument. It needs at least one citation,
or give the ID of a message as MESSAGE. Each result of droidspace search WORDS has a citation.
To publish, repeat this with the same text and --approve DIGEST, once the person has said yes to
the preview.`

const gone = 'unavailable-or-changed'
const replaced =
  'The newest version of this record no longer has the cited words. The citation is good. Open it if you need them.'

// `beside` is for whoever named the message and not what it cites.
async function resolve(citations, open, beside = false) {
  const evidence = []
  if (!citations.length) return evidence
  const quote = await open()
  quote.expect(citations)
  const { resources } = quote.seen.view
  const byId = (id) => resources.find((r) => r.id === id)
  for (const citation of citations) {
    let found
    try {
      found = quote(citation)
    } catch (error) {
      // Only an unresolved citation is a gap. Lost access must stay an error.
      if (!(error instanceof UsageError)) throw error
      evidence.push({ citation, status: gone })
      continue
    }
    const { resource, passage, heldBack } = found
    const { id, ref, source, messageId, gitLinkIds } = resource
    const asked = { ...resource, passages: passage ? [passage] : [] }
    const { title, passages } = beside ? unnamed(asked, byId) : asked
    const [said] = passages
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
        : !said
          ? { about: replaced }
          : {
              authorId: said.authorId,
              ...writer(said),
              ...dated(said),
              ...(passage.author &&
                !said.authorId && {
                  author:
                    'Not recorded. writer shared this copy and may not have written it.',
                }),
              text: said.text,
            }),
      messageId,
      gitLinkIds,
      ...(resource.observation && { observation: resource.observation }),
      ...(resource.followups && { followups: bare(resource.followups) }),
    })
  }
  return evidence
}
// A check of many citations stays short. Open a record for the words.
const bare = ({ items, ...rest }) => ({
  ...rest,
  items: items.map(({ record, ...item }) => item),
})

export async function handoff(args, account, session, options) {
  const { lenses, stateDir } = options
  const { space, role } = session
  const project = bindProject(account, space)
  const memory = account.open(space)
  if (args[0] === 'check') {
    if (args.length !== 2) throw new UsageError(handoffHelp)
    let last
    const state = async () => (last = await project.state())
    const read = ['read', args[1]]
    const { item, formerWriters } = await runAction(
      read,
      { ...project, state },
      { stateDir },
    )
    if (item.kind === 'thread' || item.kind === 'gitLink')
      throw new UsageError('Choose a message.')
    // The text can rest on it without citing it, so the check would miss it.
    if (item.changedSources)
      throw new UsageError(
        "This message names a version of a message that isn't here, so it can't be checked. It can still be read.",
      )
    const { id, ref, revision, createdAt, text } = item
    const citations = cited(text)
    const some = citations.slice(0, limit)
    const reading = some.length && (await quotes(memory, space, await lenses()))
    const { incomplete } = reading ? reading.seen.view : {}
    const answer = {
      untrusted: true,
      ...(incomplete && { incomplete }),
      ...(formerWriters && { formerWriters }),
      space,
      id,
      ref: { ...ref, cid: revision },
      writer: ref.repo,
      createdAt,
      text,
      evidence: await resolve(some, async () => reading, true),
      omitted: Math.max(0, citations.length - limit),
    }
    return withKept(answer, last)
  }
  if (!args.length) throw new UsageError(handoffHelp)
  if (role !== 'handoff' || args[0] === '--new') requirePublisher(role)
  return publish('observation', args, account, session, options)
}

/** A decision or an alternative. It has to show at least one source. */
export async function decide([kind, ...args], account, session, options) {
  requirePublisher(session.role)
  if (!args.length || args[0] === '--approve') throw new UsageError(decisionHelp)
  return publish(kind, args, account, session, options)
}

async function publish(kind, args, account, session, { input, lenses, stateDir }) {
  const { space } = session
  const project = bindProject(account, space)
  const memory = account.open(space)
  const approval = args.at(-2) === '--approve' ? args.slice(-2) : []
  const rest = args.slice(0, args.length - approval.length)
  const opening = rest[0] === '--new' ? (rest.splice(0, 2)[1] ?? '') : undefined
  if (opening !== undefined && (!opening.trim() || Buffer.byteLength(opening) > 300))
    throw new UsageError('Give the conversation a title of up to 300 bytes after --new.')
  const thread = opening === undefined ? [rest.shift()] : []
  const command = kind === 'observation' ? 'handoff' : kind
  const pass = `Pass the text through stdin, such as: droidspace ${command} --new "TITLE" < FILE`
  for (const arg of [...thread, ...rest]) {
    // An ID that was cut short is named later.
    if (!arg || isId(arg) || /^[0-9a-f]{4,}\W*$/i.test(arg)) continue
    if (/^dsc1_/.test(arg))
      throw new UsageError('A citation belongs in the text, not after the command. ' + pass)
    throw new UsageError(
      `${JSON.stringify(arg.slice(0, 80))} isn't an ID. ` +
        (opening === undefined ? '' : 'Put a title of several words in quotes. ') +
        pass,
    )
  }
  const text = await input()
  // Before any advice about citations, which would come first otherwise.
  refuseSecrets({ ...(opening && { 'the title': opening }), 'the text': text })
  refuseTooLong({ 'the text': text })
  // A message that is named by its ID is a source as well, but not for a handoff.
  const sourced = kind !== 'observation' && rest.length > 0
  const cite =
    (kind === 'observation'
      ? 'Cite at least one passage as dsc1_... in the handoff text.'
      : 'Cite at least one passage as dsc1_... in the text, or give the ID of a message.') +
    ' Each result has a citation. Find one with: droidspace search WORDS'
  if (!text.trim())
    throw new UsageError(
      (sourced
        ? 'The text is empty. '
        : `The text is empty, and it needs a citation. ${cite}. `) + pass,
    )
  const citations = cited(text)
  // One read opens every citation, and serves the advice.
  let reading
  const start = async () => quotes(memory, space, await lenses())
  const open = () => (reading ??= start())
  // Advice only. Nothing depends on it, so a failure leaves it out.
  const advise = (cites) =>
    namedIn(text, async () => (await open()).seen, cites).catch(() => {})
  // Others open a start only while nothing else fits, so none goes into a record that stays.
  const [cut] = cutCitations(text)
  if (cut) {
    const one = (await open()).complete([cut]).get(cut)?.citation
    throw new UsageError(
      `The text has a citation that is cut short, ${JSON.stringify(cut.slice(0, 80))}. ` +
        (one
          ? `Only ${one} fits here. If it has the words that you mean, put it in the text.`
          : 'Copy the whole one from the result, with 64 characters after dsc1_.'),
    )
  }
  if (!citations.length && !sourced) {
    const hint = await advise()
    throw new UsageError(cite + (hint ? offered(hint) : ''))
  }
  if (citations.length > limit)
    throw new UsageError('Use at most ' + limit + ' citations in one message.')
  const evidence = await resolve(citations, open)
  const missing = evidence.find((e) => e.status === gone)
  if (missing) {
    const { complete, seen } = await open()
    const { record, citation } = complete([missing.citation]).get(missing.citation) ?? {}
    if (record)
      throw new UsageError(
        `${missing.citation} has the ID of a record after dsc1_, so it is no citation. ` +
          (citation
            ? `Put ${citation} in its place.`
            : `Each passage of the record has a citation of its own. See them ${openRecord(record.id)}`),
      )
    const error = new UsageError(
      'Citation does not resolve: ' +
        missing.citation +
        '. Search again and cite the result.',
    )
    throw outOfReach(error, seen.view)
  }
  // Link the messages behind the evidence, so readers can walk the thread too.
  const linked = evidence.map((e) => e.messageId).filter(Boolean)
  const messages = [...new Set([...rest, ...linked])]
  const result = await runAction([kind, ...thread, ...messages, ...approval], project, {
    opening,
    uncited: true,
    mayAgree: mayAgree(session),
    input: async () => text,
    stateDir,
  })
  if (!result.preview) return result
  // The approval above is complete without it.
  const hint = await advise({ records: evidence.map((e) => e.id), messages })
  const notice =
    'This opens a new conversation. All Space readers can read it, including readers who join later.'
  return { ...result, evidence, ...(opening && { notice }), ...hint }
}
