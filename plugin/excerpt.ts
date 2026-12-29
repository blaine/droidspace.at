import type { BbPluginApi } from '@get-bb/plugin-sdk'
import { defaultPolicy, type FilterKind, type FilterPolicy } from './filter-policy.ts'
import { findings } from '../src/filter.mjs'
import { applyPolicy } from './filter.ts'
import { SkipError } from './skip-reason.ts'

// Errors carry a category. Never put any of the text in them.
function sizedText(text: string) {
  if (typeof text !== 'string' || !text.trim())
    throw new SkipError('empty', 'Expected nonblank text.')
  if (
    text.length > 16384 ||
    Buffer.byteLength(text) > 16384 ||
    [...new Intl.Segmenter().segment(text)].length > 4096
  )
    throw new SkipError(
      'too-long',
      'Expected text up to 4096 graphemes and 16384 bytes per message.',
    )
  return text
}

// For messages a person writes and reviews. Refuse a likely secret instead of
// changing their words. The section settings cover automatic sharing only.
export function checkedText(text: string) {
  sizedText(text)
  if (findings(text).some(({ kind }) => kind === 'secret'))
    throw new SkipError('secret', 'Possible credential in message.')
  return text
}

export async function excerpt(
  bb: BbPluginApi,
  threadId: string,
  userSeq: number,
  assistantSeq: number,
  // `shown` is the reply bb reported when the thread went idle.
  { policy = defaultPolicy, shown }: { policy?: FilterPolicy; shown?: string } = {},
): Promise<{ prompt: string; reply: string; removed: FilterKind[] }> {
  if (
    !threadId.trim() ||
    !Number.isSafeInteger(userSeq) ||
    userSeq < 1 ||
    !Number.isSafeInteger(assistantSeq) ||
    assistantSeq <= userSeq
  )
    throw new Error('Expected a thread and two ordered message sequences.')

  const threads = bb.sdk.threads
  // Not whether it is idle: the next message can be running already. Whether this turn has
  // completed is asked below.
  const thread = await threads.get({ threadId })
  if (
    thread.id !== threadId ||
    thread.visibility !== 'visible' ||
    thread.deletedAt !== null
  )
    throw new SkipError('incomplete', 'Expected a visible, undeleted thread.')

  async function read(seq: number) {
    const { message } = await threads.message({ threadId, seq })
    if (
      message.kind !== 'conversation' ||
      message.threadId !== threadId ||
      message.messageSeq !== seq ||
      message.sourceSeqEnd !== seq
    )
      throw new SkipError('incomplete', 'Expected a complete plain message.')
    if (
      message.attachments !== null &&
      Object.values(message.attachments).some((v) =>
        Array.isArray(v) ? v.length > 0 : v !== 0,
      )
    )
      throw new SkipError('attachment', 'Expected a message without attachments.')
    return message
  }

  const user = await read(userSeq)
  if (
    user.role === 'user' &&
    (user.initiator !== 'user' ||
      user.senderThreadId !== null ||
      user.systemMessageKind !== 'unlabeled' ||
      user.systemMessageSubject !== null)
  )
    throw new SkipError('automatic', 'Expected a message that a person wrote.')
  // A `steer` is a message that somebody added while the agent worked.
  if (
    user.role !== 'user' ||
    user.turnRequest.kind !== 'message' ||
    user.turnRequest.status !== 'accepted'
  )
    throw new SkipError('incomplete', 'Expected a plain user message that was accepted.')
  if (user.turnRequest.isGrouped !== false)
    throw new SkipError('grouped', 'Expected a plain user message, not several.')
  if (user.mentions.length)
    throw new SkipError('mention', 'Expected a plain user message without mentions.')
  sizedText(user.text)
  const assistant = await read(assistantSeq)
  if (
    assistant.role !== 'assistant' ||
    assistant.turnRequest !== null ||
    !assistant.turnId ||
    (user.turnId !== null && assistant.turnId !== user.turnId) ||
    assistant.sourceSeqStart <= userSeq
  )
    throw new SkipError('incomplete', 'Expected an assistant reply from the same turn.')
  if (user.turnId === null) {
    const rows = await threads.events.list({
      threadId,
      afterSeq: userSeq - 1,
      beforeSeq: assistantSeq,
      types: ['client/turn/requested', 'turn/input/accepted'],
      limit: 3,
    })
    const [request, accepted] = rows
    if (
      rows.length !== 2 ||
      request.seq !== userSeq ||
      request.type !== 'client/turn/requested' ||
      accepted.type !== 'turn/input/accepted' ||
      accepted.scope.kind !== 'turn' ||
      accepted.scope.turnId !== assistant.turnId ||
      !request.data.requestId ||
      request.data.requestId !== accepted.data.clientRequestId
    )
      throw new SkipError('incomplete', 'Expected matching initial request')
  }
  const [end] = await threads.events.list({
    threadId,
    afterSeq: assistantSeq,
    types: ['turn/completed', 'turn/started'],
    order: 'asc',
    limit: 1,
  })
  if (
    end?.type !== 'turn/completed' ||
    end.scope.kind !== 'turn' ||
    end.scope.turnId !== assistant.turnId ||
    end.data.status !== 'completed'
  )
    throw new SkipError('incomplete', 'Expected a completed turn')
  // Compare before removing anything.
  if (shown !== undefined && assistant.text !== shown)
    throw new SkipError('incomplete', 'Expected the reply shown at idle')
  sizedText(assistant.text)
  const { texts, removed } = applyPolicy([user.text, assistant.text], policy)
  const [prompt, reply] = texts.map(sizedText)
  return { prompt, reply, removed }
}
