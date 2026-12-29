import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { useAppeared } from './appeared.ts'
import { begun, changed, ended, reason, says, type Sent, type Step } from './sent.ts'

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
// What somebody agrees to with their first share. The approval covers it.
export const agreement = z.object({ lead: z.string(), text: z.string() })
// Shown if hidden records of this account become readable again with this share.
export const comesBack = z.object({ about: z.string() })
const preview = envelope.extend({
  preview: z.literal(true),
  writer: did,
  audience: z.literal('All Space readers'),
  readers: z.array(did),
  approval: digest,
  agreement: agreement.optional(),
  comesBack: comesBack.optional(),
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
// A question or a reply that somebody is writing.
export type Ask = {
  text: string
  to: string
  reply: boolean
  sent?: Sent
  // Whether what may have been shared was a reply. Somebody can write something else since.
  replied?: boolean
}
type Props = {
  target: Place
  me: string
  handles: Record<string, string>
  writer: boolean
  run: (request: ConversationRequest) => Promise<unknown>
  // The panel keeps it, because the form can go away before somebody is finished, or
  // before the answer to a share comes.
  ask?: Ask
  onAsk?: (next: (before?: Ask) => Ask) => void
  // The message that it was about is gone. The panel says so above the form.
  moved?: boolean
  // Tells its field from the one of another question.
  name?: string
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
  // Where the person can agree, if that is what is missing and this sign-in can't save it.
  readonly page?: string
  constructor(message: string, reason?: string, page?: string) {
    super(message)
    this.reason = reason
    this.page = page
  }
}

/** The text that somebody agrees to, right above the button or the box that does it. */
export function Agreement({ lead, text }: { lead?: string; text: string }) {
  return (
    <>
      {lead && <strong>{lead}</strong>}
      <div className="ds-agreement ds-stack">
        {text.split('\n\n').map((words) => (
          <p key={words}>{words}</p>
        ))}
      </div>
    </>
  )
}
/**
 * What becomes readable again, above the button that does it and above any agreement. Its
 * first two sentences say what happens, and the rest what somebody can do about it.
 */
export function ComesBack({ about }: { about: string }) {
  const [, what = '', rest = about] = /^(.*?\. .*?\.) (.*)$/s.exec(about) ?? []
  return (
    <>
      {what && (
        <p>
          <strong>{what}</strong>
        </p>
      )}
      <p>{rest}</p>
    </>
  )
}
/**
 * For a sign-in that can't save the agreement. Never tell anybody to connect again, because
 * that would stop sharing for all their projects.
 */
export function AgreeElsewhere({
  page,
  space,
  next,
}: {
  page?: string
  space: string
  next: string
}) {
  const first = 'Your sign-in in this bb can’t store your agreement.'
  const last = `Your connection here stays as it is. Once you have agreed, ${next}`
  return page ? (
    <>
      {first} The web console asks you to sign in once, only for this. {last}
    </>
  ) : (
    <>
      {first} Agree on the command line:{' '}
      <code>droidspace --profile agree login HTTPS_PDS {space} agreement</code>, and then{' '}
      <code>droidspace --profile agree agree</code>. Put the address of your account’s
      server in place of HTTPS_PDS. {last}
    </>
  )
}
/** The way to that page. In a row of buttons, it is the main one. */
export function AgreementLink({ page, className }: { page?: string; className: string }) {
  return (
    page && (
      <a className={className} href={page} target="_blank" rel="noopener noreferrer">
        Agree in the web console ↗
      </a>
    )
  )
}
/** Both for a preview, which stands in a status line. */
export function AgreeBeforeSharing({ page, space }: { page?: string; space: string }) {
  return (
    <>
      <AgreeElsewhere {...{ page, space }} next="preview it again. Your text stays here." />
      <AgreementLink page={page} className="ds-away" />
    </>
  )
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

/** After a share without an answer, wherever the conversation can be read. */
export const lookFirst = 'Look in the conversation first.'

// Whoever writes after a success starts the next one.
const edited: Step = (before) => (before?.status?.made ? undefined : changed(before))

function Selection({
  me,
  target,
  writer,
  handles,
  run,
  ask: kept,
  onAsk,
  moved,
  name: field,
}: Props & { target: Target }) {
  const name = (id: string) => handles[id] || 'Unresolved account · ' + id
  const recipients = Object.keys(handles).filter(
    (id) => id !== me && did.safeParse(id).success,
  )
  const suggested = recipients.includes(target.repo) ? target.repo : ''
  const first: Ask = { text: '', to: suggested, reply: false }
  const [own, setOwn] = useState<Ask>()
  const ask = (onAsk ? kept : own) ?? first
  const { text, reply, sent } = ask
  const edit = (next: (before: Ask) => Ask) =>
    (onAsk ?? setOwn)((before) => next(before ?? first))
  const step = (next: Step) => edit((before) => ({ ...before, sent: next(before.sent) }))
  const [, message] = projectCollections(target.space)
  // Somebody chosen before may have lost access since. Without the readers, nobody knows.
  const to = recipients.includes(ask.to) ? ask.to : ''
  const unreachable = !!ask.to && !to && me in handles
  const [review, setReview] = useState<{ request: Draft; value: Preview }>()
  const [context, setContext] = useState<Item>()
  useAppeared(review ?? context)
  const [accepted, setAccepted] = useState(false)
  const [working, setBusy] = useState(false)
  const busy = working || !!sent?.sending
  const line = busy
    ? 'Working…'
    : sent &&
      (moved || review
        ? reason(sent)
        : [says(sent), sent.unsure && lookFirst].filter(Boolean).join(' '))
  const lock = useRef(false)
  const quoted = useRef<HTMLTextAreaElement>(null)
  function change(to: Partial<Ask>) {
    setReview(undefined)
    edit((before) => ({ ...before, ...to, sent: edited(before.sent) }))
  }
  // What a closed form was only reading or previewing doesn't matter to the next one.
  const gone = useRef(false)
  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
    }
  }, [])
  async function execute(request: Request) {
    if (lock.current || sent?.sending) return
    lock.current = true
    setBusy(true)
    setReview(undefined)
    const approved = request.action !== 'read' && !!request.approval
    step(approved ? begun : edited)
    const what = reply ? 'reply' : 'question'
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
          // The key comes from the message alone, and this approval covers more.
          (review?.value.agreement || review?.value.comesBack
            ? !/^review_[a-f0-9]{64}$/.test(data.ref.rkey)
            : data.ref.rkey !== 'review_' + request.approval)
        )
          throw Error()
        const status = { says: 'Published to the Space.', made: data.ref }
        edit((before) => ({ ...before, text: '', sent: ended(status)(before.sent) }))
      } else {
        if (!('preview' in data) || !matches(data, request)) throw Error()
        setReview({ request, value: data })
      }
    } catch (error) {
      if (gone.current && !approved) return
      if (error instanceof Refused)
        step(
          ended({
            says: error.message,
            ...(error.reason === 'agreement' && { elsewhere: { page: error.page } }),
          }),
        )
      else if (approved)
        edit((before) => ({
          ...before,
          replied: reply,
          sent: ended({ says: `We can’t tell whether your ${what} was shared.` }, true)(),
        }))
      else
        step(
          ended({
            says: 'Unavailable. Check access, recipient and record eligibility, then try again.',
          }),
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
      {writer && !(moved && sent?.status?.made) && (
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
                  change({ text: '', reply: e.target.value === 'reply' })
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
                <select value={to} onChange={(e) => change({ to: e.target.value })}>
                  <option value="">Choose a reader</option>
                  {recipients.map((id) => (
                    <option key={id} value={id}>
                      {name(id)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!reply && unreachable && (
              <p>The person you chose can’t read here any more. Choose somebody else.</p>
            )}
            <p>Omit credentials, local paths and private context.</p>
            <label>
              Message{' '}
              <textarea
                data-field="message"
                data-name={field}
                rows={4}
                maxLength={16384}
                value={text}
                onChange={(e) => change({ text: e.target.value })}
              />
            </label>
            {!review ? (
              <button
                type="button"
                disabled={!text.trim() || (!reply && !to) || (reply && target.repo === me)}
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
                  Nothing {sent?.unsure && 'more '}is shared until this preview is
                  confirmed. Read it first.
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
                {review.value.comesBack && <ComesBack {...review.value.comesBack} />}
                {review.value.agreement && <Agreement {...review.value.agreement} />}
                {sent?.unsure && (
                  <strong>
                    {ask.replied === reply
                      ? `We can’t tell whether you have shared this ${reply ? 'reply' : 'question'} before. If you have, this can make a second one. Look in this conversation first.`
                      : `${sent.unsure} ${lookFirst}`}
                  </strong>
                )}
                <div className="ds-line">
                  <button
                    type="button"
                    className="ds-primary"
                    onClick={() =>
                      execute({ ...review.request, approval: review.value.approval })
                    }
                  >
                    {review.value.agreement ? 'Agree' : 'Approve'} and publish to Space
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReview(undefined)
                      step(edited)
                    }}
                  >
                    Cancel preview
                  </button>
                </div>
              </div>
            )}
          </div>
        </fieldset>
      )}
      <p role="status">
        {line}{' '}
        {!busy && sent?.status?.elsewhere && (
          <AgreeBeforeSharing {...sent.status.elsewhere} space={target.space} />
        )}
      </p>
      {moved ? null : !context ? (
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
