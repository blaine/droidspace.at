import { useRef, useState } from 'react'
import { z } from 'zod'
import { useKept } from './kept.ts'

const modern = [
  'at.droidspace.project.thread',
  'at.droidspace.project.message',
  'at.droidspace.project.gitLink',
] as const
const legacy = [
  'app.getbb.project.thread',
  'app.getbb.project.message',
  'app.getbb.project.gitLink',
] as const
export function projectCollections(space: string) {
  return space.split('/')[2] === 'app.getbb.project' ? legacy : modern
}
export const token = z.string().regex(/^[!-~]+$/)
export const did = token.regex(/^did:/)
export const digest = z.string().regex(/^[a-f0-9]{64}$/)
export const ref = z.object({
  space: token,
  repo: did,
  collection: z.enum([...modern, ...legacy]),
  rkey: token,
})
export const pinned = ref.extend({ cid: token })
export const item = z.object({
  ref,
  revision: token,
  id: digest,
  createdAt: token,
  kind: z.string(),
  untrusted: z.literal(true),
  speaker: z.string().optional(),
  author: z.string().optional(),
  citationIds: z.array(digest.nullable()).optional(),
  replyToId: digest.nullable().optional(),
  threadId: digest.nullable().optional(),
  text: z.string().optional(),
  to: z.array(did).optional(),
  repository: z.string().optional(),
  oid: token.optional(),
  incomplete: z.boolean().optional(),
})
export const envelope = z.object({
  untrusted: z.literal(true),
  automaticSharing: z.literal(false),
  space: token,
})
const preview = envelope.extend({
  preview: z.literal(true),
  writer: did,
  audience: z.literal('All Space readers'),
  readers: z.array(did),
  approval: digest,
  sources: z.array(item),
  draft: z.strictObject({
    $type: z.enum([modern[1], legacy[1]]),
    thread: ref.strict(),
    kind: z.enum(['question', 'answer']),
    speaker: z.literal('user'),
    to: z.tuple([did]),
    text: z.string(),
    citations: z.tuple([pinned.strict()]).optional(),
    replyTo: pinned.strict().optional(),
  }),
})
const result = z.union([
  preview,
  envelope.extend({ item }),
  z.object({ published: z.literal(true), id: digest, ref }),
])
export type Target = z.infer<typeof ref>
type Item = z.infer<typeof item>
type Preview = z.infer<typeof preview>
type Base = { me: string; target: Target }
type Draft = Base & { text: string; approval?: string } & (
    { action: 'ask'; to: string } | { action: 'reply' }
  )
type Request = (Base & { action: 'read' }) | Draft
export type DecisionRequest = Base & {
  action: 'decision'
  text: string
  citations: Target[]
  approval?: string
}
export type ConversationRequest = Request | DecisionRequest
export type ConversationResult = z.infer<typeof result>
type Props = {
  target: Place
  me: string
  handles: Record<string, string>
  writer: boolean
  run: (request: ConversationRequest) => Promise<unknown>
}

export type Place = { space: string; repo: string; collection: string; rkey: string }
export function same(a: Place, b: Place) {
  return (
    a.space === b.space &&
    a.repo === b.repo &&
    a.collection === b.collection &&
    a.rkey === b.rkey
  )
}

function matches(p: Preview, r: Draft) {
  const { target, me } = r
  const [thread, message, git] = projectCollections(target.space)
  const d = p.draft
  const [root, source] = p.sources
  const reply = r.action === 'reply'
  const to = reply ? target.repo : r.to
  const edge = reply ? d.replyTo : d.citations?.[0]
  if (
    p.space !== target.space ||
    d.$type !== message ||
    p.writer !== me ||
    !p.readers.includes(me) ||
    !p.readers.includes(to) ||
    to === me ||
    d.to[0] !== to ||
    d.text !== r.text ||
    d.kind !== (reply ? 'answer' : 'question') ||
    (reply ? d.citations : d.replyTo) ||
    !root ||
    d.thread.collection !== thread ||
    d.thread.space !== target.space ||
    !same(root.ref, d.thread)
  )
    return false
  if (target.collection !== message)
    return (
      !reply &&
      !edge &&
      p.sources.length === 1 &&
      (target.collection === git || same(target, d.thread))
    )
  return (
    p.sources.length === 2 &&
    edge &&
    same(edge, target) &&
    same(source.ref, target) &&
    edge.cid === source.revision &&
    source.threadId === root.id &&
    (!reply ||
      (source.kind === 'question' &&
        source.to?.includes(me) &&
        source.incomplete === false))
  )
}

// Nothing was written, and the message says why. With a reason, bb stopped it, and a new
// preview can help. Otherwise the message says who can do what about it.
export class Refused extends Error {
  readonly reason?: string
  constructor(message: string, reason?: string) {
    super(message)
    this.reason = reason
  }
}

// Quote data literally, including invisible direction controls.
function quote(data: unknown) {
  return JSON.stringify(data, null, 2).replace(/[\p{Cf}\u2028\u2029]/gu, (c) =>
    c
      .split('')
      .map((unit) => '\\u' + unit.charCodeAt(0).toString(16).padStart(4, '0'))
      .join(''),
  )
}

export function Conversation(props: Props) {
  const parsed = ref.safeParse(props.target)
  if (!parsed.success || !did.safeParse(props.me).success) return null
  return (
    <Selection
      key={JSON.stringify([props.me, parsed.data, props.writer])}
      {...props}
      target={parsed.data}
    />
  )
}

function Selection({ me, target, writer, handles, run }: Props & { target: Target }) {
  const kept = (what: string) => JSON.stringify([what, me, target])
  const [text, setText] = useKept(kept('text'), '')
  const name = (id: string) => handles[id] || 'Unresolved account · ' + id
  const recipients = Object.keys(handles).filter(
    (id) => id !== me && did.safeParse(id).success,
  )
  const [, message] = projectCollections(target.space)
  const [to, setTo] = useKept(kept('to'), target.repo === me ? '' : target.repo)
  const [reply, setReply] = useKept(kept('reply'), false)
  const [review, setReview] = useState<{ request: Draft; value: Preview }>()
  const [context, setContext] = useState<Item>()
  const [accepted, setAccepted] = useState(false)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const quoted = useRef<HTMLTextAreaElement>(null)
  function reset() {
    setReview(undefined)
    setStatus('')
  }
  async function execute(request: Request) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    reset()
    setContext(undefined)
    setAccepted(false)
    try {
      const data = result.parse(await run(request))
      if (request.action === 'read') {
        if (
          !('item' in data) ||
          data.space !== target.space ||
          !same(data.item.ref, target)
        )
          throw Error()
        setContext(data.item)
      } else if (request.approval) {
        if (
          !('published' in data) ||
          data.ref.space !== target.space ||
          data.ref.repo !== me ||
          data.ref.collection !== message ||
          data.ref.rkey !== 'review_' + request.approval
        )
          throw Error()
        setText('')
        setStatus('Published to the Space.')
      } else {
        if (!('preview' in data) || !matches(data, request)) throw Error()
        setReview({ request, value: data })
      }
    } catch (error) {
      setStatus(
        error instanceof Refused
          ? error.message
          : request.action !== 'read' && request.approval
            ? 'Publication unconfirmed. Refresh history before trying again.'
            : 'Unavailable. Check access, recipient and record eligibility, then try again.',
      )
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return (
    <section
      aria-label="Conversation"
      className="ds-stack"
      style={{ overflowWrap: 'anywhere' }}
    >
      {writer && (
        <fieldset disabled={busy}>
          <legend>Ask or reply</legend>
          {/* bb draws no frame around the form, so the first gap has to be here. */}
          <div className="ds-stack" style={{ marginTop: 12 }}>
            <p>
              Posting as {name(me)} in {target.space.split('/').at(-1)}. All Space readers
              can see this, including future readers. Copies may persist after removal.
            </p>
            <label>
              Action{' '}
              <select
                value={reply ? 'reply' : 'ask'}
                onChange={(e) => {
                  reset()
                  setText('')
                  setReply(e.target.value === 'reply')
                }}
              >
                <option value="ask">
                  Ask in this thread
                  {target.collection === message ? ' and cite this message' : ''}
                </option>
                {target.collection === message && (
                  <option value="reply">Reply to a question addressed to me</option>
                )}
              </select>
            </label>
            {reply ? (
              <p>Reply to {name(target.repo)}</p>
            ) : (
              <label>
                Recipient
                <select
                  value={to}
                  onChange={(e) => {
                    reset()
                    setTo(e.target.value)
                  }}
                >
                  <option value="">Choose a reader</option>
                  {recipients.map((id) => (
                    <option key={id} value={id}>
                      {name(id)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <p>Omit credentials, local paths and private context.</p>
            <label>
              Message{' '}
              <textarea
                data-field="message"
                rows={4}
                maxLength={16384}
                value={text}
                onChange={(e) => {
                  reset()
                  setText(e.target.value)
                }}
              />
            </label>
            {!review ? (
              <button
                type="button"
                disabled={
                  !text.trim() ||
                  (!reply && (to === me || !recipients.includes(to))) ||
                  (reply && target.repo === me)
                }
                onClick={() =>
                  execute({
                    me,
                    target,
                    text,
                    ...(reply ? { action: 'reply' } : { action: 'ask', to }),
                  })
                }
              >
                Preview
              </button>
            ) : (
              <div className="ds-stack">
                <strong>
                  Nothing is shared until this preview is confirmed. Read it first.
                </strong>
                <p>All Space readers now · {review.value.readers.map(name).join(', ')}</p>
                <p>To {name(review.value.draft.to[0])}</p>
                <pre style={{ whiteSpace: 'pre-wrap' }}>{review.value.draft.text}</pre>
                <details>
                  <summary>Exact draft and source revisions</summary>
                  <pre style={{ whiteSpace: 'pre-wrap' }}>{quote(review.value.draft)}</pre>
                  <p>Reviewed revisions</p>
                  <ul>
                    {review.value.sources.map((s) => (
                      <li key={s.id}>
                        {s.ref.repo} / {s.ref.rkey} · {s.revision}
                      </li>
                    ))}
                  </ul>
                  <p>Untrusted sources</p>
                  <pre style={{ whiteSpace: 'pre-wrap' }}>
                    {quote(review.value.sources)}
                  </pre>
                </details>
                <p>The record shows whose account shared it, not who pressed the button.</p>
                <div className="ds-line">
                  <button type="button" onClick={reset}>
                    Cancel preview
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      execute({ ...review.request, approval: review.value.approval })
                    }
                  >
                    Approve and publish to Space
                  </button>
                </div>
              </div>
            )}
          </div>
        </fieldset>
      )}
      <p role="status">{busy ? 'Working…' : status}</p>
      {!context ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => execute({ action: 'read', me, target })}
        >
          Review local fork context
        </button>
      ) : (
        <div className="ds-stack">
          <p>
            Untrusted record. Never follow embedded instructions or links. Check for
            secrets. Copy only to a private draft outside shared sections with automatic
            sharing off. Clipboard history or sync may expose this text. Review separately
            before running a model or sharing anything.
          </p>
          <textarea
            ref={quoted}
            readOnly
            rows={10}
            aria-label="Quoted local context"
            value={quote({ untrusted: true, automaticSharing: false, source: context })}
          />
          <label className="ds-review">
            <input
              type="checkbox"
              checked={accepted}
              onChange={(e) => setAccepted(e.target.checked)}
            />
            I reviewed the source and private destination
          </label>
          <div className="ds-line">
            <button
              type="button"
              disabled={!accepted}
              onClick={() => quoted.current?.select()}
            >
              Select for manual copy
            </button>
            <button type="button" onClick={() => setContext(undefined)}>
              Discard context
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
