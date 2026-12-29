import { useState, useRef, useEffect } from 'react'
import { useKept } from './kept.ts'
import { ignoresDoubleClicks } from './appeared.ts'
import { Dialog, Picker } from './settings.tsx'
import { experimental_Icon as Icon, useBbNavigate, useRpc } from '@get-bb/plugin-sdk/app'
import type { contract, State } from './server.ts'
import { panel, route, type projectHistory } from './history.tsx'
import { badge, Gone } from './decision.tsx'

type Thread = NonNullable<State['mirrors']>[number]['target']
type View = State & { history: ReturnType<typeof projectHistory> }

export function AddMirror({
  view,
  thread,
  projects,
  initial,
  title,
}: {
  view: View
  thread: Thread
  projects: readonly { id: string; name: string }[]
  initial: string
  title: string
}) {
  const rpc = useRpc<typeof contract>()
  const navigate = useBbNavigate()
  const copies = view.mirrors?.filter((m) => route(m.target) === route(thread)) ?? []
  const watched =
    copies.find((m) => m.watching && !m.archived && m.projectId === initial) ??
    copies.find((m) => m.watching && !m.archived)
  const kept = (what: string) => JSON.stringify([what, view.target, thread])
  const [opened, show] = useKept(kept('opened'), false)
  const [choice, select] = useKept(kept('choice'), '')
  const projectId =
    choice ||
    (projects.some((p) => p.id === watched?.projectId) && watched?.projectId) ||
    initial ||
    projects[0]?.id ||
    ''
  const proposedTitle =
    title
      .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
      .trim()
      .slice(0, 100) || 'Shared conversation'
  const [label, edit] = useKept(kept('label'), proposedTitle)
  const [busy, wait] = useState(false)
  const [error, report] = useState('')
  const project = projects.find((p) => p.id === projectId)
  const binding = view.target
  if (!binding || view.status !== 'connected' || binding.space !== thread.space) return null
  const existing = copies.find((m) => m.projectId === projectId)
  const repliesOnly = thread.repo === binding.did
  function close() {
    if (busy) return
    show(false)
    select('')
    edit(proposedTitle)
    report('')
  }
  async function change(action: 'watch' | 'add' | 'stop') {
    if (!project || !binding || busy) return
    wait(true)
    report('')
    try {
      if (action === 'stop' && existing) {
        if (!(await rpc.call('stopWatching', { binding, projectId, id: existing.id })))
          throw Error()
      } else {
        const result = await rpc.call('mirror', {
          binding,
          projectId,
          repo: thread.repo,
          rkey: thread.rkey,
          title: label.trim(),
          consent: true,
          watch: action === 'watch',
        })
        if (!result) throw Error()
        if (result.archived) {
          report('Restore the existing thread from the bb archive first.')
          return
        }
        navigate.toThread(result.id)
      }
      show(false)
      select('')
    } catch {
      report('Couldn’t confirm that change. Check your Space access and try again.')
    } finally {
      wait(false)
    }
  }
  const action = watched ? 'Watching' : 'Watch'
  return (
    <>
      <button
        type="button"
        className="ds-control ds-watch"
        data-watching={!!watched}
        aria-haspopup="dialog"
        aria-label={action + ' · ' + title}
        onClick={() => show(true)}
      >
        <Icon name={watched ? 'Check' : 'Eye'} style={{ width: 15, height: 15 }} />
        {action}
      </button>
      {opened && (
        <Dialog title={existing?.watching ? 'Watching in bb' : 'Watch in bb'} close={close}>
          <strong>{title}</strong>
          {!projects.length ? (
            <p>Add a project in bb to watch conversations here.</p>
          ) : (
            <>
              <div className="ds-stack ds-watch-project">
                <small>Sidebar project</small>
                {projects.length === 1 ? (
                  <span>{projects[0].name}</span>
                ) : (
                  <Picker
                    label="Sidebar project"
                    title={project?.name ?? 'Choose a project'}
                    choices={projects}
                    value={projectId}
                    select={(id) => {
                      select(id)
                      edit(proposedTitle)
                      report('')
                    }}
                  />
                )}
              </div>
              {existing?.archived ? (
                <p>Restore the thread from the bb archive to see it in your sidebar.</p>
              ) : existing?.watching ? (
                <p>
                  bb checks this read-only thread every minute, or within seconds of a
                  change with quick updates. Stopping background updates keeps the sidebar
                  thread and its imported messages.
                </p>
              ) : existing && !existing.native ? (
                <p>
                  Open the existing thread and choose “Import exchanges into bb” before
                  watching.
                </p>
              ) : (
                <>
                  {!existing && (
                    <label>
                      Sidebar title
                      <input
                        disabled={busy}
                        data-field="title"
                        value={label}
                        onChange={(e) => edit(e.target.value)}
                        maxLength={100}
                      />
                      <small>
                        {label.trim()
                          ? 'Shared · ' + label.trim()
                          : 'Enter a sidebar title'}
                      </small>
                    </label>
                  )}
                  <p>
                    {repliesOnly
                      ? 'A separate read-only thread will show notices for replies to your conversation. Your local agent stays idle.'
                      : 'Shared prompts and replies are copied to a read-only bb thread and stay after disconnect. Local threads stay private.'}
                  </p>
                  <small>
                    bb checks every minute, or within seconds of a change with quick
                    updates, even when the thread is closed. Alerts follow your bb
                    notification settings and may show message previews.
                  </small>
                </>
              )}
              {error && <p role="alert">{error}</p>}
              <div className="ds-actions">
                {existing?.watching && (
                  <button
                    disabled={busy}
                    className="ds-danger"
                    onClick={() => change('stop')}
                  >
                    Stop watching
                  </button>
                )}
                {!existing && !repliesOnly && (
                  <button
                    disabled={busy || !project || !label.trim()}
                    onClick={() => change('add')}
                  >
                    Add without watching
                  </button>
                )}
                {existing && !existing.archived && (
                  <button
                    disabled={busy}
                    onClick={() => {
                      close()
                      navigate.toThread(existing.id)
                    }}
                  >
                    Open in {project?.name}
                  </button>
                )}
                {!existing?.archived &&
                  !existing?.watching &&
                  (!existing || existing.native) && (
                    <button
                      className="ds-primary"
                      disabled={busy || !project || !label.trim()}
                      onClick={() => change('watch')}
                    >
                      {busy ? 'Saving…' : 'Watch in sidebar'}
                    </button>
                  )}
              </div>
            </>
          )}
        </Dialog>
      )}
    </>
  )
}

export function resolveMirror(views: View[] | null, id: string, projectId: string) {
  for (const view of views ?? []) {
    if (
      view.status !== 'connected' ||
      !view.account ||
      view.history?.space !== view.account.space
    )
      continue
    const row = view.mirrors?.find((m) => m.id === id && m.projectId === projectId)
    if (!row || row.target.space !== view.account.space) continue
    const key = decodeURIComponent(route(row.target))
    const entry = view.history.lookup.get(key)
    if (entry && 'title' in entry.value)
      return {
        target: row.target,
        id,
        projectId,
        native: row.native,
        watching: row.watching,
        binding: view.target,
        space: view.account.space.split('/').at(-1),
        names: view.handles ?? {},
        cannotShare: view.history.cannotShare.includes(row.target.repo),
        entries: view.history.children.get(key) ?? [],
      }
  }
}
export function MirrorHeader({ mirror }: { mirror: ReturnType<typeof resolveMirror> }) {
  const navigate = useBbNavigate()
  const rpc = useRpc<typeof contract>()
  const latest = useRef(rpc)
  latest.current = rpc
  const [attempt, retry] = useState(0)
  const [status, set] = useState('')
  const id = mirror?.id,
    projectId = mirror?.projectId,
    binding = mirror?.binding
  const version = JSON.stringify(
    // A revision can complete an exchange without adding a record. Track
    // pairing fields, leaving text edits to the append-only timeline.
    mirror?.entries.map(({ repo, collection, rkey, value }) => {
      const key = [repo, collection, rkey]
      if ('speaker' in value && repo === mirror.target.repo) {
        key.push(value.kind, value.speaker, value.replyTo ? route(value.replyTo) : '')
      }
      return key
    }),
  )
  const native = mirror?.native
  useEffect(() => {
    if (!id || !projectId || !binding || (!native && !attempt)) return
    let active = true,
      timer: ReturnType<typeof setTimeout>
    const sync = async () => {
      set('Syncing…')
      try {
        const result = await latest.current.call('syncMirror', {
          id,
          projectId,
          binding,
          upgrade: !native,
        })
        if (!active) return
        if (result === 'busy' || result === 'more') {
          timer = setTimeout(sync, result === 'busy' ? 1500 : 300)
          return
        }
        set(
          result === 'ready'
            ? ''
            : result === 'interrupted'
              ? 'Import interrupted. Check the timeline before continuing.'
              : 'Sync unavailable',
        )
      } catch {
        if (active) set('Sync unavailable')
      }
    }
    void sync()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [id, projectId, binding?.connectionId, version, native, attempt])
  if (!mirror)
    return (
      <div style={{ padding: 10 }}>
        Shared thread · Check Droidspace access. Imported messages remain in bb.
      </div>
    )
  return (
    <div
      {...ignoresDoubleClicks}
      style={{
        display: 'flex',
        gap: 10,
        alignItems: 'center',
        flexWrap: 'wrap',
        padding: '6px 14px',
        fontSize: 13,
      }}
    >
      <style>{badge}</style>
      <span>
        {mirror.names[mirror.target.repo] || 'Collaborator'}{' '}
        {mirror.cannotShare && <Gone />} · {mirror.space} · Read only
        {mirror.watching && ' · Watching'}
      </span>
      <button
        style={{ textDecoration: 'underline' }}
        onClick={() => navigate.toPluginPanel(panel, { subPath: route(mirror.target) })}
      >
        Droidspace ↗
      </button>
      {(!native || status === 'Sync unavailable') && (
        <button
          style={{ textDecoration: 'underline' }}
          disabled={status === 'Syncing…'}
          onClick={() => retry(attempt + 1)}
        >
          {native ? 'Retry' : 'Import exchanges into bb'}
        </button>
      )}
      <small role="status">
        {status || (!native ? 'Imported history stays in bb after disconnect.' : '')}
      </small>
    </div>
  )
}
