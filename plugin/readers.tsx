// Asks who can read a Space now, after somebody joined or left, before sharing goes on in the
// same sections. The person confirms exactly what stands here, so nobody's name above a button
// that can be pressed ever changes by itself.
import { useRpc } from '@get-bb/plugin-sdk/app'
import { useEffect, useState } from 'react'
import { useAppeared } from './appeared.ts'
import { letIn, own } from './notice.tsx'
import { Row, SharingReview, handle, conjunction, owns, projectNames } from './settings.tsx'
import type { Seen } from './reader.ts'
import type { State, contract } from './server.ts'

type Group = State['groups'][number]
type Section = Pick<Group, 'projectId' | 'sectionId'>
type Asks = Section & NonNullable<Group['asks']>
// What the card has: everybody who can read, their names, and the projects that wait.
type Shown = { readers: string[]; names: Record<string, string>; projects: Asks[] }

const find = <T extends Section>(rows: T[], { projectId, sectionId }: Section) =>
  rows.find((row) => row.projectId === projectId && row.sectionId === sectionId)
function latest(state: State): Shown | undefined {
  if (!state.account) return
  const projects = state.groups.flatMap((group) => {
    const { projectId, sectionId, asks } = group
    return asks && owns(state, group) ? [{ projectId, sectionId, ...asks }] : []
  })
  const { readers } = state.account
  const ids = [...readers, ...projects.flatMap((p) => p.gone)]
  const names = ids.flatMap((id) => {
    const name = handle(state, id)
    return name ? [[id, name]] : []
  })
  return { readers, names: Object.fromEntries(names), projects }
}
const differ = (a: Shown, b: Shown) => {
  // Projects that no longer ask aren't on the card any more, and new ones aren't yet.
  const rows = a.projects.filter((p) => find(b.projects, p))
  const text = ({ readers, projects }: Shown) =>
    JSON.stringify([
      readers,
      rows.map((p) => find(projects, p)!).map(({ added, gone }) => [added, gone]),
    ])
  return text(a) !== text(b)
}

// Sections that asked when this page could last read the Space. Without it, bb doesn't know
// why they are paused.
const waiting = new Set<string>()
const unread = (state: State, { sectionId, enabled, paused }: Group) =>
  !state.account && !state.problem && !enabled && !paused && waiting.has(sectionId)
/** Whether the card stands in the place of the status of this project. */
export const asksReaders = (state: Seen, group?: Group) =>
  !!group && !state.reading && (!!group.asks || unread(state, group))

const title = 'Sharing is paused until you confirm who can read'
const changed =
  'The people who can read this Space have just changed. The list above is no longer right.'
const unsure =
  'We can’t tell whether this was saved. If the card still says that sharing is paused in a minute, try again.'
const after = {
  nothing: 'Confirmed. Sharing goes on with the next message that the agent gets.',
  something:
    'The readers are confirmed. There is one more thing to decide before sharing goes on:',
  unknown:
    'The readers are confirmed. We can’t check now whether there is anything else to decide. If there is, it appears here.',
}
// The last answer. `next` is there once every project of the card is confirmed, and `started`
// is what this one asked with, because the state from before the answer can still be here.
type Done = { next?: keyof typeof after; started?: number }

function People({ card, me, named }: { card: Shown; me: string; named: Named }) {
  const { readers, names, projects } = card
  // For whom somebody is new or gone, if that isn't so for all projects of the card.
  const where = (which: 'added' | 'gone', id: string) => {
    const rows = projects.filter((p) => p[which].includes(id))
    return rows.length < projects.length ? named(rows) : ''
  }
  const every = (which: 'added' | 'gone') => [...new Set(projects.flatMap((p) => p[which]))]
  const [added, gone] = [every('added'), every('gone')]
  const others = readers.filter((id) => id !== me).map((id) => names[id] ?? id)
  const apart = gone.some((id) => where('gone', id))
  return (
    <>
      {added.length > 0 ? (
        <div>
          {added.map((id) => (
            <div key={id}>
              New: <strong>{names[id] ?? 'No name'}</strong> · ID {id}
              {where('added', id) && ', new for ' + where('added', id)}
            </div>
          ))}
          {apart
            ? gone.map((id) => (
                <div key={id}>
                  Can no longer read: {names[id] ?? id}
                  {where('gone', id) && ', for ' + where('gone', id)}
                </div>
              ))
            : gone.length > 0 && (
                <div>
                  Can no longer read: {conjunction(gone.map((id) => names[id] ?? id))}
                </div>
              )}
        </div>
      ) : (
        <div>
          Nobody is new.
          {gone.map((id, i) => (
            <span key={id}>
              {i === 0 ? ' Can no longer read: ' : i < gone.length - 1 ? ', ' : ' and '}
              <strong>{names[id] ?? id}</strong>
              {where('gone', id) && ', for ' + where('gone', id)}
            </span>
          ))}
        </div>
      )}
      {added.length > 0 ? (
        <p>
          Whoever is new can already read everything in this Space, also what was shared
          before they joined. That doesn’t depend on whether you confirm. If somebody
          shouldn’t read it, ask the owner of the Space to remove them. If you aren’t sure
          whose account it is, ask the owner which ID they added, and compare it with the
          one above.
        </p>
      ) : (
        <p>Sharing pauses whenever the readers change, also when the list gets shorter.</p>
      )}
      <p>
        {others.length
          ? `Everybody who can read this Space now: ${conjunction(['you', ...others])}`
          : 'Only you can read this Space now.'}
      </p>
    </>
  )
}
type Named = (rows: Section[]) => string

export function ReadersChanged({
  state,
  projects,
  projectId,
  projectName,
  group,
}: {
  state: State
  projects: readonly { id: string; name: string }[]
  projectId: string
  projectName: string
  group: Group
}) {
  const rpc = useRpc<typeof contract>()
  const [shown, show] = useState<Shown>()
  const [busy, saving] = useState(false)
  const [message, report] = useState('')
  const [done, finish] = useState<Done>()
  // The state in which bb had found another list than the one on the card.
  const [refused, refuse] = useState<State>()
  const [stopping, stop] = useState(false)
  const { asks } = group
  const now = latest(state)
  // Of all projects, because without the Space each has a card of its own.
  useEffect(() => {
    if (!state.account) return
    for (const { sectionId, asks } of state.groups.filter((g) => owns(state, g)))
      if (asks) waiting.add(sectionId)
      else waiting.delete(sectionId)
  }, [state])
  const named: Named = (rows) =>
    projectNames(
      rows.map((row) => row.projectId),
      projects,
    )

  const asked = !!asks && asks.started !== done?.started
  // With what bb knows about these projects by now.
  const live = shown && {
    ...shown,
    projects: shown.projects.flatMap((p) => find(now?.projects ?? [], p) ?? []),
  }
  const stays = busy || asked || (!!done && !done.next && !!live?.projects.length)
  if (shown && !stays) show(undefined)
  if (!shown && now && asked) {
    show(now)
    finish(undefined)
    report('')
    refuse(undefined)
  }
  // Never another name for an account, but one that was missing can come.
  if (shown && now && Object.keys(now.names).some((id) => !shown.names[id]))
    show({ ...shown, names: { ...now.names, ...shown.names } })

  const lost = unread(state, group)
  const other = !!shown && !!now && differ(shown, now)
  const outdated = other || refused === state
  // Until the new state is here, and then as long as it says the same.
  const next = !shown && !lost ? done?.next : undefined
  const holds =
    !!next &&
    (!!asks ||
      (next === 'nothing'
        ? group.enabled
        : group.paused === 'agreement' || group.paused === 'returning'))
  useAppeared(
    shown || lost || holds
      ? JSON.stringify([shown?.readers, outdated, lost, next, group.paused])
      : undefined,
  )

  async function confirm() {
    if (!live || busy || outdated || !state.target) return
    const { readers } = live
    const rows = live.projects.map(({ projectId, sectionId, started }) => ({
      ...{ projectId, sectionId, started },
    }))
    const binding = state.target
    saving(true)
    report('')
    try {
      const answer = await own(
        () => rpc.call('confirmReaders', { binding, readers, projects: rows }),
        (said) => {
          const id = said.state === 'confirmed' && said.id
          return id ? rows.map((row) => letIn(id, row.sectionId)) : []
        },
      )
      if (answer.state === 'changed') return refuse(state)
      const { saved, failed } =
        answer.state === 'confirmed'
          ? answer
          : { saved: [], failed: rows.map((row) => row.projectId) }
      const [yes, no] = [saved, failed].map((ids) =>
        rows.filter((row) => ids.includes(row.projectId)),
      )
      if (no.length)
        report(
          yes.length
            ? `Confirmed for ${named(yes)}. It couldn’t be saved for ${named(no)}, and sharing stays paused there. Try again.`
            : `Your confirmation couldn’t be saved for ${named(no)}. Sharing stays paused there. Try again.`,
        )
      if (!yes.length) return
      const all = !no.length && answer.state === 'confirmed'
      finish({ started: find(yes, group)?.started, ...(all && { next: answer.next }) })
      show(
        all ? undefined : { ...live, projects: live.projects.filter((p) => find(no, p)) },
      )
    } catch {
      report(unsure)
    } finally {
      saving(false)
    }
  }

  const stops = (
    <button disabled={busy} onClick={() => stop(true)}>
      Stop sharing from {group.anyProject ? 'this section' : projectName}…
    </button>
  )
  const review = stopping && (
    <SharingReview
      {...{ state, group, projectId, projectName }}
      change="stop"
      close={() => stop(false)}
    />
  )
  if (lost)
    return (
      <Row field="Status">
        <div className="ds-stack">
          {/* It can go on by itself once the Space is back. */}
          <strong>Sharing was paused when we last checked</strong>
          <p>
            The people who can read this Space had changed. We can’t check now who can read
            it, so you can’t confirm it yet.
          </p>
          <div className="ds-line">{stops}</div>
        </div>
        {review}
      </Row>
    )
  if (!live)
    return next && holds ? (
      // Once the status itself is there, it stands below this and has the label.
      <Row field={asks ? 'Status' : undefined}>
        <strong role="status">{after[next]}</strong>
      </Row>
    ) : null
  // As it was, while a newer list is there but nobody has asked for it, and while the new
  // state is faster than the answer.
  const card = other || !live.projects.length ? shown! : live
  const waits = card.projects[0]?.next ?? 'unknown'
  const these = card.projects.length === 1 ? 'for this project' : 'for these projects'
  const alone = card.readers.every((id) => id === state.account?.did)
  return (
    <Row field="Status">
      <div className="ds-stack">
        <strong>{title}</strong>
        <People card={card} me={state.account?.did ?? ''} named={named} />
        <p>
          Nothing new is shared from {named(card.projects)} now. If you confirm,{' '}
          {waits === 'nothing'
            ? `sharing starts again ${these}${alone ? '.' : ', and what is shared reaches everybody on this list.'}`
            : `there ${waits === 'something' ? 'is' : 'may be'} one more thing to decide before sharing starts again ${these}.`}
          {!alone && ' Everybody else who shares in this Space confirms in their own bb.'}
        </p>
        <p>
          {waits === 'nothing' &&
            'A message that still waits in the queue is shared then too, with its answer, once the agent gets it. '}
          Messages that the agent got during the pause, or is still answering when you
          confirm, aren’t shared later, and neither are their answers. But a later answer
          can repeat something from them, and that is shared.
        </p>
        {message && <p role="alert">{message}</p>}
        {outdated && <p role="alert">{changed}</p>}
        <div className="ds-line">
          {outdated ? (
            <button
              className="ds-primary"
              disabled={busy || !other}
              onClick={() => {
                show(now)
                report('')
              }}
            >
              Show the new list
            </button>
          ) : (
            <button className="ds-primary" disabled={busy} onClick={confirm}>
              {waits === 'nothing' ? 'Confirm and go on sharing' : 'Confirm these readers'}
            </button>
          )}
          {find(card.projects, group) && stops}
        </div>
      </div>
      {review}
    </Row>
  )
}
