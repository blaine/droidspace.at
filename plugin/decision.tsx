import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { z } from 'zod'
import { cameLater } from '../src/recall.mjs'
import {
  AgreeBeforeSharing,
  Agreement,
  agreement,
  ComesBack,
  comesBack,
  did,
  digest,
  envelope,
  item,
  pinned,
  projectCollections,
  ref,
  Refused,
  same,
  token,
  type DecisionRequest,
  type Place,
  type Target,
} from './conversation.tsx'
import { useAppeared } from './appeared.ts'
import { begun, changed, ended, reason, says, type Sent, type Step } from './sent.ts'
import { MoreBelow, useMoreBelow } from './more-below.tsx'

const mention = z.object({
  ref,
  createdAt: token,
  text: z.string(),
  title: z.string().optional(),
})
const later = z.object({
  total: z.number(),
  through: z.boolean(),
  items: z.array(mention),
  missing: z.boolean(),
})
const preview = envelope.extend({
  preview: z.literal(true),
  writer: did,
  audience: z.literal('All Space readers'),
  readers: z.array(did),
  approval: digest,
  agreement: agreement.optional(),
  comesBack: comesBack.optional(),
  // The conversation first, then what the decision cites.
  sources: z.tuple([item, item]).rest(item),
  draft: z.strictObject({
    $type: token,
    thread: ref.strict(),
    kind: z.literal('decision'),
    speaker: z.literal('user'),
    text: z.string(),
    citations: z.array(pinned.strict()).min(1),
  }),
  later,
  formerWriters: z.object({ total: z.number(), about: z.string() }).optional(),
  keptWriters: z.object({ about: z.string() }).optional(),
  goesOn: z.object({ total: z.number(), last: token, next: ref }).optional(),
})
const receipt = z.object({
  published: z.literal(true),
  created: z.boolean(),
  id: digest,
  ref,
})
const result = z.union([preview, receipt])
type Preview = z.infer<typeof preview>
type Later = z.infer<typeof later>
type GoesOn = { total: number; last: string; next: Place }
type Row = Place & {
  value: {
    createdAt: string
    text?: string
    title?: string
    thread?: Place
    speaker?: string
    kind?: string
    replyTo?: Place
  }
}
type Source = {
  at: Place
  createdAt: string
  what: string
  text: string
  // It answers a message that nobody can read here.
  unanswered: boolean
}

type Props = {
  me: string
  target: Place
  names: Record<string, string>
  // Whose records stay, although they can no longer share.
  cannotShare?: readonly string[]
  draft?: string
  onDraft?: (text: string) => void
  // What it cites. The panel keeps it, because it's chosen on the messages themselves.
  cites: Place[]
  onCite: (places: Place[]) => void
  // Whether the form only says what was shared.
  onShared: (shared: boolean) => void
  // What became of the last share. The panel keeps it for the decision, because the form
  // can go away before the answer comes.
  sent?: Sent
  onSent?: (step: Step) => void
  // The panel says already, above the form, that a share got no answer.
  told?: boolean
  // The message is a decision itself.
  changing?: boolean
  // The records that the panel has already.
  rows: Row[]
  canOpen: (place: Place) => boolean
  onOpen: (place: Place) => void
  run: (request: DecisionRequest) => Promise<unknown>
}

function fits(p: Preview, { me, target, text, citations }: DecisionRequest) {
  const [thread, message] = projectCollections(target.space)
  const [root, ...sources] = p.sources
  const { draft } = p
  return (
    p.space === target.space &&
    p.writer === me &&
    p.readers.includes(me) &&
    draft.$type === message &&
    draft.text === text &&
    draft.thread.collection === thread &&
    same(root.ref, draft.thread) &&
    sources.length === citations.length &&
    draft.citations.length === citations.length &&
    citations.every((place) => sources.some((source) => same(source.ref, place))) &&
    sources.every(
      (source, i) =>
        same(source.ref, draft.citations[i]) &&
        source.revision === draft.citations[i].cid &&
        source.threadId === root.id,
    )
  )
}

// The same words would only fail again.
const aboutWords = ['secret', 'too-long', 'cut-citation']

// The usual margins take a third of a narrow panel.
const quoted = { margin: '0 0 0 16px' }
export const day = (time: string) =>
  new Date(time).toLocaleDateString(undefined, { dateStyle: 'long' })
// By the dates that stand there, so not by the hours between them.
function distance(from: string, to: string) {
  const [a, b] = [from, to].map((time) => new Date(time).setHours(0, 0, 0, 0))
  const days = Math.round((b - a) / 86400000)
  if (!days) return 'the same day as'
  const n = Math.abs(days)
  return `${n} ${n === 1 ? 'day' : 'days'} ${days < 0 ? 'before' : 'after'}`
}
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : one + 's'}`

// Nothing here can tell who presses a button. That agents leave it alone is a rule in the
// skill, so no words here may say that a person confirmed anything.
export function Decision(props: Props) {
  const target = ref.safeParse(props.target)
  if (!target.success || !did.safeParse(props.me).success) return null
  return <Form {...props} target={target.data} />
}

const placeOf = ({ space, repo, collection, rkey }: Place) =>
  JSON.stringify([space, repo, collection, rkey])

// The server takes no more either.
export const mostCited = 10
/** A message with the one that it answers, if that is in the same conversation. */
export function withAnswered(message: Row, rows: Row[]): Place[] {
  const { thread, replyTo } = message.value
  const answered = replyTo && rows.find((row) => same(row, replyTo))
  const home = answered?.value.thread
  return home && thread && same(home, thread) ? [answered, message] : [message]
}
// As the conversation calls them. A decision is no prompt, whoever its speaker is.
const nameOf = (kind = 'exchange', speaker?: string) =>
  kind !== 'exchange'
    ? kind[0].toUpperCase() + kind.slice(1)
    : speaker === 'assistant'
      ? 'Assistant'
      : 'Prompt'

// All of a message. A long one scrolls in a box, which says that more follows.
function Words({ text, about }: { text: string; about: string }) {
  const box = useRef<HTMLDivElement>(null)
  const { long, more } = useMoreBelow(box, text)
  return (
    <div>
      <div
        ref={box}
        className="ds-words"
        {...(long && { tabIndex: 0, role: 'group', 'aria-labelledby': about })}
      >
        {text}
      </div>
      {long && <MoreBelow more={more} />}
    </div>
  )
}
function Form({
  me,
  target,
  names,
  cannotShare = [],
  draft = '',
  onDraft,
  cites,
  onCite,
  onShared,
  sent: kept,
  onSent,
  told,
  changing,
  rows,
  canOpen,
  onOpen,
  run,
}: Props & { target: Target }) {
  const [text, setText] = useState(draft)
  const type = (words: string) => {
    setText(words)
    onDraft?.(words)
  }
  const [review, setReview] = useState<{ value: Preview; citations: Target[] }>()
  const [own, setOwn] = useState<Sent>()
  const sent = onSent ? kept : own
  const step = onSent ?? setOwn
  const status = sent?.status
  const [working, setBusy] = useState(false)
  const busy = working || !!sent?.sending
  // Another choice needs another preview. What was shared stays said.
  const choice = JSON.stringify(cites.map(placeOf))
  const [chosen, setChosen] = useState(choice)
  if (choice !== chosen) {
    setChosen(choice)
    setReview(undefined)
    // The panel does the same where it keeps the choice.
    if (!onSent) setOwn(changed)
  }
  useAppeared(review ?? choice)
  const wanted = useRef(choice)
  useEffect(() => {
    wanted.current = choice
  }, [choice])
  const lock = useRef(false)
  // A pressed button is disabled and then gone, and the keyboard focus with it. So what
  // comes next takes it, but never from where somebody put it meanwhile.
  const form = useRef<HTMLElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const go = useRef<HTMLButtonElement>(null)
  const first = useRef<HTMLLegendElement>(null)
  const said = useRef<HTMLParagraphElement>(null)
  const next = useRef<React.RefObject<HTMLElement | null>>(null)
  useEffect(() => {
    if (busy || !next.current) return
    const target = next.current.current
    next.current = null
    const active = document.activeElement
    // Safari doesn't focus a button on a click, but what stands around it.
    const { current } = form
    if (!active || active.contains(current) || current?.contains(active)) target?.focus()
  })
  const made = !!status?.made
  // An open preview says it itself, above its button.
  const line = busy ? 'Working…' : sent && (told || review ? reason(sent) : says(sent))
  // Gone again as soon as this is, whichever way somebody goes on.
  useLayoutEffect(() => {
    if (!made) return
    onShared(true)
    return () => onShared(false)
  }, [made])
  // The shared decision appears above the result and pushes it out of view. Once, or the
  // page would jump at every later read.
  const shared = useRef<Target>(undefined)
  useEffect(() => {
    const made = shared.current
    if (!made || !rows.some((row) => same(row, made))) return
    shared.current = undefined
    if (said.current === document.activeElement)
      said.current?.scrollIntoView?.({ block: 'nearest' })
  }, [rows, status])
  // What the panel knows already. The preview reads the Space again. A message that was
  // taken back is cited again if it returns.
  const index = useMemo(() => new Map(rows.map((row) => [placeOf(row), row])), [rows])
  const there = cites.filter((place) => index.has(placeOf(place)))
  const gone = cites.length - there.length
  const known = useMemo(() => {
    const found = cameLater(rows, there, placeOf)
    if (!found) return
    const titles = new Map(rows.map((row) => [placeOf(row), row.value.title]))
    const { cited, skipped, mentions, direct, next } = found
    const [first] = next
    return {
      cited: cited as Row[],
      skipped: skipped as Row[],
      total: mentions.length,
      through: mentions.length > direct,
      items: mentions.map(({ value, ...at }: any) => ({
        ref: at,
        createdAt: value.createdAt,
        text: value.text,
        title: titles.get(placeOf(value.thread)),
      })),
      missing: false,
      ...(first && {
        goesOn: {
          total: next.length,
          last: next.at(-1).value.createdAt,
          next: first as Place,
        },
      }),
    }
  }, [rows, choice])
  const account = (id: string) =>
    id === me ? 'your account' : names[id] ? `${names[id]}’s account` : 'an unnamed account'
  const origin = (repo: string, title?: string, all?: boolean) =>
    `${all ? 'All shared' : 'Shared'} from ${account(repo)}${title ? `, in “${title}”` : ''}. Writer not recorded.`

  const tag = (repo: string) => cannotShare.includes(repo) && <Gone />

  async function send(approval?: string) {
    if (lock.current || sent?.sending) return
    lock.current = true
    setBusy(true)
    step(approval ? begun : changed)
    setReview(undefined)
    // What the preview showed is shared, even if a message has disappeared here since. Then
    // the server stops it.
    const citations = (approval && review?.citations) || there.map((at) => ref.parse(at))
    const request: DecisionRequest = {
      ...{ action: 'decision', me, target, text, citations },
      ...(approval && { approval }),
    }
    const readers = review?.value.readers.length ?? 0
    try {
      const data = result.parse(await run(request))
      if ('preview' in data) {
        if (approval || !fits(data, request)) throw Error()
        // Somebody chose another message while this was on its way.
        if (wanted.current !== choice) return
        setReview({ value: data, citations })
        next.current = first
        return
      }
      const { space, repo, collection } = data.ref
      const [, message] = projectCollections(target.space)
      if (space !== target.space || repo !== me || collection !== message) throw Error()
      type('')
      step(
        ended({
          says: data.created
            ? `Shared with ${plural(readers, 'reader')}. Nobody is notified.`
            : 'This decision is already shared. Nothing new was written.',
          made: data.ref,
        }),
      )
      next.current = said
      if (data.created) shared.current = data.ref
    } catch (error) {
      next.current = go
      if (error instanceof Refused) {
        const reword = !!error.reason && aboutWords.includes(error.reason)
        step(
          ended({
            says: error.message,
            again: !!error.reason && !reword,
            ...(error.reason === 'agreement' && { elsewhere: { page: error.page } }),
          }),
        )
        if (reword) next.current = field
      } else if (approval)
        step(
          ended(
            {
              says: 'We can’t tell whether your decision was shared. Look under Decisions first.',
            },
            true,
          ),
        )
      else
        step(
          ended({ says: 'The preview could not be made. Nothing was shared. Try again.' }),
        )
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  const open = (at: Place, label: string) =>
    canOpen(at) && (
      <button type="button" className="ds-link" onClick={() => onOpen(at)}>
        {label}
      </button>
    )
  const quote = (words: string) => <p style={{ whiteSpace: 'pre-wrap' }}>{words}</p>
  // With several sources, `since` is left out: it would have to say which one it means.
  function mentions({ total, through, items, missing }: Later, since?: string) {
    if (!total && !missing) return null
    const one = total === 1
    const about = since
      ? `${one ? 'mentions' : 'mention'} the one you cite`
      : `${one ? 'mentions one' : 'mention ones'} that you cite`
    return (
      <section aria-label="Later messages" className="ds-stack">
        {total > 0 && (
          <strong>
            {plural(total, 'later message')} {about}
            {through && ', directly or through another message'}. Read {one ? 'it' : 'them'}{' '}
            before you share this.
          </strong>
        )}
        {items.map((m) => (
          <blockquote key={JSON.stringify(m.ref)} style={quoted}>
            <small>
              {day(m.createdAt)}
              {since && `, ${distance(since, m.createdAt)} the message you cite`}
            </small>
            {quote(m.text)}
            <small>{origin(m.ref.repo, m.title)}</small>
            {tag(m.ref.repo)}
            {canOpen(m.ref) && (
              <div>
                {open(m.ref, 'Open this message')}{' '}
                {here(m.ref)
                  ? 'to add it to the decision'
                  : 'to write the decision from there'}
                , if it changes what you want to say.
              </div>
            )}
          </blockquote>
        ))}
        {total > items.length && (
          <p>
            Only the latest {items.length} of {total} are shown here.
          </p>
        )}
        {missing && (
          <p>{total ? 'More later messages' : 'Later messages'} may be missing here.</p>
        )}
      </section>
    )
  }
  const homeOf = (place: Place) => index.get(placeOf(place))?.value.thread
  function here(place: Place) {
    // The message on which this was started can be gone.
    const [home, own] = [homeOf(place), homeOf(target) ?? (there[0] && homeOf(there[0]))]
    return !!home && !!own && same(home, own)
  }
  // Without `change`, nothing can be taken out here.
  function sources(list: Source[], change?: boolean) {
    const [first] = list
    const together = list.every(({ at }) => at.repo === first.at.repo)
    return (
      <>
        {list.map((source) => (
          <Cited
            key={placeOf(source.at)}
            source={source}
            origin={together ? undefined : origin(source.at.repo)}
            tag={together ? undefined : tag(source.at.repo)}
            onTakeOut={
              change && list.length > 1
                ? () => {
                    next.current = field
                    onCite(cites.filter((place) => !same(place, source.at)))
                  }
                : undefined
            }
          />
        ))}
        {together && (
          <div>
            <small>{origin(first.at.repo, undefined, list.length > 1)}</small>
            {tag(first.at.repo)}
          </div>
        )}
      </>
    )
  }
  function skipped(list: Row[]) {
    const [first] = list
    if (!first) return null
    const one = list.length === 1
    return (
      <p>
        <strong>
          {one
            ? '1 earlier message isn’t cited.'
            : `${list.length} earlier messages aren’t cited.`}
        </strong>{' '}
        {open(first, one ? 'Go to it' : 'Go to the first')}
        {canOpen(first) && '. '}
        {one ? 'If it says' : 'If one of them says'} a part of the result, or what held
        before, choose <b>Add to the decision</b> there. Whoever finds that message later
        also finds your decision.
      </p>
    )
  }
  // `after` names the message that this counts from.
  const onward = (goesOn: GoesOn | undefined, after: string, advice?: boolean) =>
    goesOn && (
      <p>
        <strong>
          This conversation goes on: {plural(goesOn.total, 'message')} after {after},{' '}
          {goesOn.total > 1 && 'the last '}on {day(goesOn.last)}.
        </strong>{' '}
        {advice &&
          `${goesOn.total > 1 ? 'One of them' : 'It'} may have changed the result. `}
        {open(goesOn.next, 'Read on from there')}
      </p>
    )
  const preview = review?.value
  const [, ...previewed] = preview?.sources ?? []
  const several = known && known.cited.length > 1
  const last = known?.cited.at(-1)
  const named = (many?: boolean) => (many ? 'the latest one you cite' : 'the one you cite')
  return (
    <section
      ref={form}
      aria-label="Write down a decision"
      style={{ overflowWrap: 'anywhere' }}
    >
      {status?.made ? null : !preview ? (
        <fieldset disabled={busy}>
          <legend>What was decided?</legend>
          {/* bb draws no frame around the form, so the first gap has to be here. */}
          <div className="ds-stack" style={{ marginTop: 12 }}>
            {known && mentions(known, several ? undefined : last?.value.createdAt)}
            {onward(
              known?.goesOn,
              last && same(last, target) ? 'this one' : named(several),
              true,
            )}
            {changing && <p>To change this decision, say what replaces it and why.</p>}
            <p>
              Only write down what is settled. Others will probably rely on it without
              opening this conversation.
              {!changing &&
                index.has(placeOf(target)) &&
                ' If this message already says it all, you don’t need a decision.'}
            </p>
            <p>
              Put the whole result in one place: what holds now, and what changed. Use the
              words that somebody would search for. If it matters who decided, say so. The
              record only shows whose account shared it.
            </p>
            <strong>What it cites</strong>
            {known &&
              sources(
                known.cited.map(({ value, ...at }: Row) => ({
                  at,
                  createdAt: value.createdAt,
                  what: nameOf(value.kind, value.speaker),
                  text: value.text ?? '',
                  unanswered: !!value.replyTo && !index.has(placeOf(value.replyTo)),
                })),
                true,
              )}
            <p role="status" className="ds-said">
              {gone > 0 &&
                (gone === 1
                  ? '1 message that you cited can’t be read any more, so it isn’t cited now. Take out what only that message said.'
                  : `${gone} messages that you cited can’t be read any more, so they aren’t cited now. Take out what only they said.`)}
            </p>
            {known && skipped(known.skipped)}
            {there.length ? (
              <p>
                Copy numbers, limits and conditions word for word from{' '}
                {several ? 'these messages' : 'this message'}. If a sentence is unclear to
                you, quote it and say what is unclear. Don’t guess, and share the rest all
                the same.
              </p>
            ) : (
              <p>
                A decision cites at least one message. Choose <b>Add to the decision</b> on
                a message of this conversation that says what you wrote down, or a part of
                it.
              </p>
            )}
            <textarea
              ref={field}
              data-field="decision"
              aria-label="What was decided?"
              rows={4}
              maxLength={16384}
              value={text}
              onChange={(e) => {
                step(changed)
                type(e.target.value)
              }}
            />
            <p>
              Leave out passwords, private paths and anything that not every reader should
              see.
            </p>
            <button
              ref={go}
              type="button"
              disabled={!text.trim() || !there.length}
              onClick={() => send()}
            >
              {status?.again ? 'Preview again' : 'Preview'}
            </button>
          </div>
        </fieldset>
      ) : (
        <fieldset disabled={busy}>
          <legend ref={first} tabIndex={-1}>
            Nothing {sent?.unsure && 'more '}is shared until this preview is confirmed. Read
            it first.
          </legend>
          <div className="ds-stack" style={{ marginTop: 12 }}>
            <strong>What will be shared</strong>
            {quote(preview.draft.text)}
            <strong>What it cites</strong>
            <p>
              Compare each part of your text with{' '}
              {previewed.length > 1
                ? 'these messages. Take out what none of them says'
                : 'this message. Take out what it doesn’t say'}
              , or add the message that says it.
            </p>
            {sources(
              previewed.map((source) => ({
                at: source.ref,
                createdAt: source.createdAt,
                what: nameOf(source.kind, source.speaker),
                text: source.text ?? '',
                unanswered: source.replyToId === null,
              })),
            )}
            {mentions(
              preview.later,
              previewed.length > 1 ? undefined : previewed[0]?.createdAt,
            )}
            {preview.formerWriters && <p>{preview.formerWriters.about}</p>}
            {preview.keptWriters && <p>{preview.keptWriters.about}</p>}
            {onward(preview.goesOn, named(previewed.length > 1))}
            <strong>Who can read it</strong>
            <p>{audience(preview.readers, me, names)}</p>
            <p>
              The record shows whose account shared it, not who pressed the button.
              <br />
              You can take a decision back only on the command line, with{' '}
              <code>droidspace withdraw</code>. Copies that people made remain.
            </p>
            {preview.comesBack && <ComesBack {...preview.comesBack} />}
            {preview.agreement && <Agreement {...preview.agreement} />}
            {sent?.unsure && (
              <p>
                <strong>
                  We can’t tell whether you have shared this decision before. If you have,
                  this can make a second one. Look under Decisions first.
                </strong>
              </p>
            )}
            <div className="ds-line">
              <button
                type="button"
                className="ds-primary"
                onClick={() => send(preview.approval)}
              >
                {preview.agreement ? 'Agree and share' : 'Share'} this decision with{' '}
                {plural(preview.readers.length, 'reader')}
              </button>
              <button
                type="button"
                onClick={() => {
                  next.current = field
                  setReview(undefined)
                }}
              >
                Change the text
              </button>
            </div>
          </div>
        </fieldset>
      )}
      <p
        role="status"
        ref={said}
        tabIndex={-1}
        style={{ scrollMargin: 12, marginTop: line ? 12 : 0 }}
      >
        {line} {!busy && status?.made && open(status.made, 'Open the decision')}
        {!busy && status?.elsewhere && (
          <AgreeBeforeSharing {...status.elsewhere} space={target.space} />
        )}
      </p>
    </section>
  )
}

// For the header of a thread too, which has none of the panel's styles.
export const badge =
  '.ds-badge{font-size:12px;background:var(--muted);border-radius:6px;padding:3px 7px;font-weight:550}'

/** Stands beside the name of an account whose records stay. */
export const Gone = () => <span className="ds-badge">Can no longer share here</span>

function Cited({
  source,
  origin,
  tag,
  onTakeOut,
}: {
  source: Source
  origin?: string
  tag?: React.ReactNode
  onTakeOut?: () => void
}) {
  const id = useId()
  return (
    <blockquote style={quoted}>
      <small id={id}>
        {day(source.createdAt)} · {source.what}
      </small>
      <Words text={source.text} about={id} />
      {source.unanswered && (
        <div>
          <small>The message that this one answers can’t be read here.</small>
        </div>
      )}
      {origin && (
        <div>
          <small>{origin}</small>
          {tag}
        </div>
      )}
      {onTakeOut && (
        <button
          type="button"
          className="ds-link"
          aria-label={'Take out: ' + source.text.slice(0, 60)}
          onClick={onTakeOut}
        >
          Take out
        </button>
      )}
    </blockquote>
  )
}

function audience(readers: string[], me: string, names: Record<string, string>) {
  const others = readers.filter((id) => id !== me)
  const list = [
    'You',
    ...others.flatMap((id) => names[id] || []),
    // Somebody unknown matters most to whoever decides by this.
    ...others.filter((id) => !names[id]),
  ]
  const all = new Intl.ListFormat('en-GB', { type: 'conjunction' }).format(list)
  return `${all} now, and everybody who is added later.`
}
