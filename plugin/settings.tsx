import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  MenuContainer,
} from './bb-menu.tsx'
import { experimental_Icon as Icon, useBbNavigate, useRpc } from '@get-bb/plugin-sdk/app'
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { useAppeared } from './appeared.ts'
import { panel, route } from './history.tsx'
import {
  AgreeElsewhere,
  Agreement,
  AgreementLink,
  ComesBack,
  projectCollections,
} from './conversation.tsx'
import {
  describePolicy,
  filterKinds,
  kindLabels,
  listKinds,
  modeLabels,
  modesFor,
  readPolicy,
  type FilterPolicy,
} from './filter-policy.ts'
import { MoreBelow, useMoreBelow } from './more-below.tsx'
import { skipNote, unmissed } from './skip-reason.ts'
import { date, own, ownStop, turnedOn } from './notice.tsx'
import { ReadersChanged, asksReaders } from './readers.tsx'
import { because, deleted, few, lastChecked, others, silent, unread } from './says.ts'
import type { Reading, Seen } from './reader.ts'
import type { State, contract } from './server.ts'

export const settingsStyles = `
.ds-hub{container:ds-panel / inline-size}
.ds-hub .ds-page{box-sizing:border-box;max-width:760px;margin:30px auto;padding:28px 32px 42px;border:1px solid var(--border);border-radius:9px;background:var(--card,var(--background));gap:14px}
.ds-hub .ds-page,.ds-hub dialog{--ds-outline:color-mix(in srgb,var(--foreground) 8%,var(--border));--ds-fill:color-mix(in srgb,var(--foreground) 5%,var(--card,var(--background)))}
.ds-head,.ds-card-head,.ds-dialog-head{display:flex;align-items:center;justify-content:space-between;gap:12px}
.ds-head>div{min-width:0}
.ds-hub .ds-brand{display:block;line-height:15px;letter-spacing:.015em;text-transform:uppercase}
.ds-head h2{display:flex;margin:4px 0 6px;font-size:23px;font-weight:700;letter-spacing:normal;line-height:28px}
.ds-hub .ds-identity{min-height:18px;margin-top:6px;font-size:15px;line-height:18px;color:var(--muted-foreground)}
.ds-hub .ds-control{border:1px solid var(--ds-outline);background:var(--ds-fill);border-radius:7px;font-size:13px;line-height:16px;font-weight:400;padding:8px 12px;cursor:pointer}
.ds-hub .ds-control:hover,.ds-hub .ds-control[data-state=open]{background:var(--muted)}
.ds-head .ds-control{flex:none;display:flex;align-items:center;gap:10px;min-height:36px}
.ds-hub button.ds-picker{display:inline-flex;align-items:center;gap:8px;min-width:0;text-align:left}
.ds-picker>span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ds-hub .ds-head .ds-picker{border:0;border-radius:6px;font:inherit;margin:-3px -6px;padding:3px 6px;max-width:calc(100% + 12px)}
.ds-head .ds-picker>span:first-child{white-space:normal;overflow-wrap:anywhere}
.ds-head .ds-picker[data-state=open]{background:var(--muted)}
.ds-head .ds-picker svg{color:var(--muted-foreground)}
.ds-switch-menu[data-side]{width:min(18rem,calc(100vw - 24px));max-height:min(24rem,var(--radix-dropdown-menu-content-available-height));overflow-y:auto;overscroll-behavior:contain}
.ds-switch-menu .ds-choice{padding:7px 10px;font-size:14px;line-height:19px;justify-content:space-between;overflow-wrap:anywhere}
.ds-switch-menu .ds-choice[aria-checked=true]:not(:focus):not([data-last-hovered]){background:var(--muted)}
.ds-choice>span{min-width:0}
.ds-choice small{display:block;font-size:12px;line-height:17px;color:var(--muted-foreground)}
@media (max-width:767px){.ds-switch-menu .ds-choice{min-height:44px}}
.ds-tab-row{display:flex;align-items:center;justify-content:space-between;gap:0 16px;flex-wrap:wrap;border-bottom:1px solid var(--border);margin:6px 0 12px}
.ds-tabs{display:flex;gap:25px}
.ds-hub .ds-tabs button{border:0;border-bottom:2px solid transparent;border-radius:0;padding:11px 0;margin-bottom:-1px;font-size:15px;line-height:18px;font-weight:400;color:var(--muted-foreground);background:transparent}
.ds-hub .ds-tabs button:hover,.ds-hub .ds-tabs button[aria-current=page]{color:var(--foreground)}
.ds-hub .ds-tabs button[aria-current=page]{border-bottom-color:#f59b52}
.ds-hub .ds-intro h2{font-size:19px;font-weight:700;letter-spacing:normal}
.ds-intro small,.ds-value small{display:block;margin-top:4px;line-height:16px}
.ds-card{border:1px solid var(--ds-outline);border-radius:10px}
.ds-card-head{padding:16px 18px;flex-wrap:wrap}
.ds-hub .ds-card-head h3{font-size:16px;line-height:22px;font-weight:700}
.ds-card-head .ds-picker{max-width:60%}
.ds-chosen{display:flex;align-items:center;min-height:34px}
.ds-card-row{display:grid;grid-template-columns:140px minmax(0,1fr) auto;gap:10px;align-items:center;border-top:1px solid var(--border);padding:13px 18px}
.ds-hub .ds-field{font-size:13px}
.ds-value{font-size:15px;line-height:18px;min-width:0;grid-column:2}
.ds-value:last-child{grid-column-end:-1}
.ds-value :is(strong,small):empty{display:block;min-height:1lh}
.ds-later{display:grid;align-content:center;min-height:38px}
.ds-value .ds-later small{margin:0}
.ds-hub .ds-action{border:0;border-radius:4px;padding:5px 0;line-height:18px;font-weight:400;text-underline-offset:3px;text-decoration:underline;justify-self:end}
.ds-hub .ds-action:hover{background:transparent;text-decoration-thickness:2px}
.ds-pill{display:inline-flex;gap:5px;align-items:center;justify-self:end;padding:4px 9px;font-size:12px;font-weight:400;line-height:16px;border-radius:20px;background:var(--muted);color:var(--foreground)}
.ds-pill.ds-success{color:#a9eac6;background:#1d3c30}
.ds-pill.ds-connected::before{content:'';width:5px;height:5px;border-radius:50%;background:currentColor}
.ds-hub dialog{box-sizing:border-box;inset:0;margin:auto;border:1px solid var(--ds-outline);background:var(--popover,var(--background));color:var(--foreground);width:min(470px,calc(100vw - 28px));max-height:calc(100dvh - 40px);overflow:hidden;border-radius:14px;padding:0;box-shadow:0 18px 70px #0003;font:inherit}
.ds-hub dialog::backdrop{background:#0008}
.ds-hub dialog[open]{display:flex;flex-direction:column}
.ds-dialog-body{flex:auto;min-height:0;overflow:auto;overscroll-behavior:contain;padding:22px 22px 4px}
.ds-hub dialog>.ds-more{box-sizing:border-box;flex:none;min-height:18px;line-height:1.2;pointer-events:none}
.ds-hub .ds-dialog-body:focus-visible{outline:none}
.ds-hub dialog:has(>.ds-dialog-body:focus-visible){outline:2px solid var(--primary);outline-offset:2px}
.ds-dialog-head{margin-bottom:16px}
.ds-hub .ds-close{border:0;padding:4px 8px;font-size:20px;line-height:20px;color:var(--muted-foreground)}
.ds-actions{display:flex;justify-content:flex-end;align-items:center;gap:8px;flex-wrap:wrap;margin-top:6px}
.ds-hub :is(a,button).ds-primary{background:var(--primary);color:var(--primary-foreground)}
.ds-hub a.ds-primary{border:1px solid var(--border);border-radius:8px;padding:6px 10px;font-size:13px;font-weight:550;text-decoration:none}
.ds-hub button.ds-danger{color:var(--destructive,var(--foreground))}
.ds-review{display:flex;align-items:baseline;gap:8px}
.ds-review input{flex:none;margin:0}
.ds-item{padding:10px 0;border-bottom:1px solid var(--border)}
@container ds-panel (max-width:800px){
 .ds-hub .ds-page{margin:14px;padding:24px}
}
@container ds-panel (max-width:620px){
 .ds-hub .ds-page{margin:0;padding:18px 14px 26px;border:0;border-radius:0}
 .ds-card-head,.ds-card-row{padding:13px 14px}
 .ds-card-row{grid-template-columns:minmax(0,1fr) auto;gap:4px 10px}
 .ds-field{grid-column:1}
 .ds-value,.ds-value:last-child{grid-column:1;grid-row:2}
 .ds-value:last-child{grid-column-end:-1}
 .ds-card-row>:is(button,.ds-pill){grid-column:2;grid-row:1/3}
 .ds-card-row>.ds-control{grid-column:1/-1;grid-row:3;justify-self:start;margin-top:6px}
 .ds-tab-row{margin:0 0 4px}
 .ds-tabs{gap:16px}
 .ds-tab-row .ds-outgoing{gap:0 4px}
 .ds-card-head .ds-picker{max-width:52%}
}
@container ds-panel (max-width:375px){
 .ds-hub .ds-card-row>button{grid-column:1/-1;grid-row:3;justify-self:start}
 .ds-card-head .ds-picker{max-width:100%}
 .ds-head{flex-wrap:wrap}
}
`

// A panel only for reading also closes on a click beside it, and ends with a button to close
// it. All others do neither, so that a slip loses nothing that somebody wrote or chose.
export function Dialog({
  title,
  close,
  reading,
  children,
}: {
  title: string
  close: () => void
  reading?: boolean
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const pressed = useRef(false)
  // A browser names the panel itself also for its padding, its scrollbar and a click that
  // went down in one place and up in another, so the place decides.
  const beside = (event: MouseEvent<HTMLDialogElement>) => {
    const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect()
    const { target, currentTarget, clientX: x, clientY: y } = event
    return target === currentTarget && (x < left || x > right || y < top || y > bottom)
  }
  const [container, setContainer] = useState<HTMLDialogElement | null>(null)
  const id = useId()
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    // Otherwise the browser would take the box that scrolls, which has no name to read out.
    dialog.querySelector<HTMLElement>('.ds-close')!.focus()
    setContainer(dialog)
    return () => dialog.close()
  }, [])
  const body = useRef<HTMLDivElement>(null)
  const { more } = useMoreBelow(body)
  // Some dialogs ask in a second step, with another title.
  useAppeared(title)
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      onPointerDown={(event) => {
        pressed.current = beside(event)
      }}
      onClick={(event) => {
        if (reading && pressed.current && beside(event)) close()
      }}
      onWheel={(event) => {
        // The line stands below the box that scrolls and lets the pointer through to here.
        if (event.target === event.currentTarget && !beside(event) && !event.ctrlKey)
          body.current!.scrollTop += event.deltaY
      }}
    >
      {/* Its last 4 pixels are for the outline of a button that has the focus. With the line
          below they are as high as the space on the other sides. With the tabIndex the keys
          scroll the text also after a click into it. */}
      <div ref={body} className="ds-dialog-body" tabIndex={-1}>
        <div className="ds-dialog-head">
          <h2 id={id}>{title}</h2>
          <button className="ds-close" aria-label="Close" onClick={close}>
            ×
          </button>
        </div>
        <MenuContainer.Provider value={container}>
          <div className="ds-stack">
            {children}
            {reading && (
              <div className="ds-actions">
                <button onClick={close}>Close</button>
              </div>
            )}
          </div>
        </MenuContainer.Provider>
      </div>
      <MoreBelow more={more} />
    </dialog>
  )
}

export function Row({
  field,
  children,
  action,
}: {
  field?: string
  children: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="ds-card-row">
      {field && <small className="ds-field">{field}</small>}
      <div className="ds-value">{children}</div>
      {action}
    </div>
  )
}

export function handle(state: State, id: string) {
  const value = state.handles?.[id]
  return value && !/did:/i.test(value) ? value : undefined
}
function name(state: State, id: string) {
  return handle(state, id) ?? id
}
function readers(state: State) {
  return state.account?.readers.map((id) => name(state, id)) ?? []
}
export function spaceName(space: string) {
  return space.split('/').at(-1) ?? ''
}

export function Picker({
  label,
  title,
  value,
  select,
  choices,
  heading = false,
}: {
  label: string
  title: string
  value?: string
  select: (id: string) => void
  choices: readonly { id: string; name: string; detail?: ReactNode }[]
  heading?: boolean
}) {
  const [open, setOpen] = useState(false)
  useAppeared(open || undefined)
  return (
    <DropdownMenu onOpenChange={setOpen}>
      <DropdownMenuTrigger
        className={heading ? 'ds-picker' : 'ds-picker ds-control'}
        aria-label={label + ', ' + title}
      >
        <span>{title}</span>
        <Icon name="ChevronDown" style={{ width: 16, height: 16, flexShrink: 0 }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        className="ds-switch-menu"
        role="menu"
        mobileTitle={label}
        aria-label={label}
        align={heading ? 'start' : 'end'}
        sideOffset={6}
        collisionPadding={12}
      >
        {choices.map((choice) => (
          <DropdownMenuItem
            key={choice.id}
            role="menuitemradio"
            aria-checked={choice.id === value}
            className="ds-choice"
            textValue={choice.name}
            onSelect={() => {
              if (choice.id !== value) select(choice.id)
            }}
          >
            <span>
              <span className="font-medium">{choice.name}</span>
              {choice.detail}
            </span>
            {choice.id === value && (
              <Icon name="Check" style={{ width: 16, height: 16, flexShrink: 0 }} />
            )}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function spaceChoices(views: Seen[]) {
  const connections = views.flatMap((view) =>
    view.target ? [{ view, target: view.target }] : [],
  )
  const multipleAccounts = new Set(connections.map(({ target }) => target.did)).size > 1
  return connections.map(({ view, target }) => {
    const code = <small>Connection {target.connectionId.slice(0, 8)}</small>
    const namesake = (other: State['target']) =>
      other !== target && spaceName(other!.space) === spaceName(target.space)
    if (view.reading || view.silent)
      return {
        id: target.connectionId,
        name: spaceName(target.space),
        // Whoever opened the menu wants to know at once.
        detail: (
          <>
            <small>
              {!view.reading
                ? 'Can’t be reached'
                : view.reading === 'slow'
                  ? 'Still reading'
                  : 'Reading…'}
            </small>
            {connections.some((c) => namesake(c.target)) && code}
          </>
        ),
      }
    const owner = handle(view, target.space.split('/')[1])
    const account = handle(view, target.did)
    return {
      id: target.connectionId,
      name: spaceName(target.space),
      detail: (
        <>
          <small>{owner ? 'Owned by ' + owner : 'Owner unavailable'}</small>
          {!view.account ? (
            <small>Access unavailable</small>
          ) : (
            multipleAccounts && (
              <small>{account ? 'Connected as ' + account : 'Account unavailable'}</small>
            )
          )}
          {(!owner || !account) && code}
        </>
      ),
    }
  })
}

export function SpaceHeading({
  state,
  views,
  switchTo,
  add,
}: {
  state: Seen
  views: Seen[]
  switchTo: (id: string) => void
  add: () => void
}) {
  const { account, target } = state
  const space = account?.space ?? target?.space
  const choices = spaceChoices(views)
  return (
    <header>
      <div className="ds-head">
        <div>
          <small className="ds-brand">{space ? 'Space' : 'Droidspace'}</small>
          <h2>
            {target && choices.length > 1 ? (
              <Picker
                heading
                label="Switch Space"
                title={spaceName(target.space)}
                value={target.connectionId}
                select={switchTo}
                choices={choices}
              />
            ) : space ? (
              spaceName(space)
            ) : state.status === 'setup' ? (
              'Connect a Space'
            ) : (
              'Access unavailable'
            )}
          </h2>
        </div>
        {(target || state.status === 'setup') && (
          <button className="ds-control" onClick={add}>
            <span aria-hidden="true">＋</span>Add a Space
          </button>
        )}
      </div>
      {account ? (
        <p className="ds-identity">
          Connected as {name(state, account.did)} ·{' '}
          {state.canManage ? 'Owner' : account.writer ? 'Writer' : 'Read only'}
        </p>
      ) : (
        // Keeps its place, so that the tabs don't move when it comes or goes.
        awaited(state) && <p className="ds-identity" aria-hidden="true" />
      )}
    </header>
  )
}

export function owns(state: State, group: Pick<State['groups'][number], 'space' | 'did'>) {
  const account = state.target ?? state.account
  return !group.space || (account?.space === group.space && account.did === group.did)
}
function label(state: State) {
  const a = state.target ?? state.account
  if (!a) return 'Unavailable'
  const [owner, account] = [a.space.split('/')[1], a.did].map((id) => state.handles?.[id])
  const code = state.target?.connectionId.slice(0, 8)
  return [
    spaceName(a.space),
    // Before the Space has answered there are no names, and that says nothing about them.
    ...(owner || account || !code
      ? [
          owner || 'Unknown owner',
          account || 'Unknown account',
          (!owner || !account) && code,
        ]
      : ['Connection ' + code]),
  ]
    .filter(Boolean)
    .join(' · ')
}
// Its answer may still come, also after a read that failed.
const awaited = (state: Seen) => !!state.target && !state.account && !state.problem
const repairMessages: Record<string, string> = {
  listed: 'The Space already lists you as a writer. No notification needed.',
  verified: 'Writer registration verified. Refresh history to see your records.',
  removed: 'The owner removed this writer. Ask them to review access.',
  denied: 'Permission denied. Check the account and writer role.',
  expired: 'The approval expired. Check registration again.',
  changed: 'The Space or repository changed. Review it again before sending.',
  'wrong-account': 'Sign in with the account shown for this Space.',
  pending: 'The server accepted the notice. Check registration again to verify it.',
  unconfirmed: 'Repair unconfirmed. Check registration before trying again.',
  unavailable: 'Cannot check registration. Verify access and an existing Space repository.',
}

function RepairWriter({ state }: { state: State }) {
  const rpc = useRpc<typeof contract>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [plan, setPlan] = useState<{ url: string; id: string; readers: string[] }>()
  useAppeared(plan)
  const callback = useRef<HTMLInputElement>(null)
  const binding = state.target
  if (!binding || !state.account?.writer || binding.space.split('/')[1] === binding.did)
    return null
  async function run(approval?: { id: string; callback: string }) {
    if (!binding || busy) return
    setBusy(true)
    setPlan(undefined)
    setMessage('')
    try {
      const result = await rpc.call(
        'repair',
        approval ? { binding, approval } : { binding },
      )
      const { url, id, readers, status } = result
      if (status === 'approve' && url && id && readers) setPlan({ url, id, readers })
      else if (status.startsWith('oauth-'))
        setMessage('Could not start Bluesky sign-in (' + status + ').')
      else if (status.startsWith('registration-'))
        setMessage('Could not read writer registration (' + status + ').')
      else setMessage(repairMessages[status] ?? repairMessages.unavailable)
    } catch {
      setMessage(
        approval
          ? repairMessages.unconfirmed
          : 'The panel could not reach the repair action. Reload Droidspace.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="ds-stack">
      <strong>Repair writer registration</strong>
      <div className="ds-stack">
        <p>
          Check whether the Space knows about your existing repository. Repair makes all its
          existing Space records discoverable to authorised readers. It sends no new
          messages.
        </p>
        {plan ? (
          <>
            <strong>{label(state)}</strong>
            <p>Current readers · {plan.readers.map((id) => name(state, id)).join(', ')}</p>
            <p>
              Approve temporary permission to notify this owner’s server. This action uses
              it once for this Space. Finish within five minutes.
            </p>
            <a
              className="ds-connect"
              href={plan.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              Authorise repair
            </a>
            <p>
              After approval, the browser may show a connection error. Copy the full address
              beginning with http://127.0.0.1 from that tab and paste it only here. Keep it
              private.
            </p>
            <form
              className="ds-stack"
              onSubmit={(event) => {
                event.preventDefault()
                const value = callback.current?.value.trim()
                if (value) void run({ id: plan.id, callback: value })
              }}
            >
              <input
                aria-label="Private return address"
                required
                type="password"
                autoComplete="off"
                placeholder="Private return address"
                ref={callback}
              />
              <button type="submit">Send registration notice</button>
              <button type="button" onClick={() => setPlan(undefined)}>
                Cancel
              </button>
            </form>
          </>
        ) : (
          <button disabled={busy} onClick={() => void run()}>
            {busy ? 'Working…' : 'Check registration'}
          </button>
        )}
        {message && <p role="status">{message}</p>}
      </div>
    </section>
  )
}

function Connection({ state, close }: { state: State; close: () => void }) {
  const rpc = useRpc<typeof contract>()
  const [confirm, ask] = useState(false)
  const [remember, keep] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, report] = useState(false)
  const target = state.target
  if (!target) return null
  async function disconnect() {
    if (!target || busy) return
    setBusy(true)
    try {
      if (await rpc.call('disconnect', { ...target, remember })) close()
      else report(true)
    } catch {
      report(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog title={confirm ? 'Disconnect Space?' : 'Manage connection'} close={close}>
      <strong>{label(state)}</strong>
      {confirm ? (
        <>
          <p>
            Disconnecting stops sharing for all projects connected to this Space. Published
            copies and the local sign-in remain. A message that is still being answered
            won’t be shared. One that is already being sent can still arrive.
          </p>
          <label className="ds-review">
            <input
              type="checkbox"
              checked={remember}
              disabled={busy}
              onChange={(e) => keep(e.target.checked)}
            />
            Let anyone on this bb server reconnect using this saved sign-in.
          </label>
          {error && <p role="alert">Could not disconnect. Check settings and sharing.</p>}
          <div className="ds-actions">
            <button disabled={busy} onClick={close}>
              Cancel
            </button>
            <button className="ds-danger" disabled={busy} onClick={disconnect}>
              Confirm disconnect
            </button>
          </div>
        </>
      ) : (
        <>
          <p>
            Everyone on this bb server can use this account. Switching the Space you view
            keeps project sharing settings unchanged.
          </p>
          {state.takeBack && (
            <section className="ds-stack">
              <strong>Your agreement</strong>
              <p>
                What you share here can stay readable if you are removed or made a reader,
                but only if you agreed to that.{' '}
                <a href={state.takeBack} target="_blank" rel="noopener noreferrer">
                  Agree or take it back in the web console ↗
                </a>
              </p>
            </section>
          )}
          {/* Its readers and its approval end with what was read. */}
          <RepairWriter key={String(!!state.account)} state={state} />
          <div className="ds-actions">
            <button className="ds-danger" onClick={() => ask(true)}>
              Disconnect Space…
            </button>
          </div>
        </>
      )}
    </Dialog>
  )
}

// Keeps the row of something that only the Space can say, so that nothing below moves when a
// read ends, however it ends.
const Later = ({ reading }: { reading?: Reading }) => (
  <div className="ds-later">
    <small>{reading === 'quiet' ? '' : 'Shown once the Space has been read.'}</small>
  </div>
)

export function SpaceAccess({ state }: { state: Seen }) {
  const [view, open] = useState<'readers' | 'connection' | null>(null)
  const { account, target } = state
  const roster = readers(state)
  const close = () => open(null)
  // It showed a list that may no longer be true, and doesn't come back by itself.
  if (view === 'readers' && !account) close()
  const manage = target && (
    <button className="ds-action" onClick={() => open('connection')}>
      Manage connection
    </button>
  )
  return (
    <section className="ds-card" aria-label="Space access">
      <div className="ds-card-head">
        <h3>Space access</h3>
        {account ? (
          <span className="ds-pill ds-success ds-connected">Connected</span>
        ) : (
          <span
            className="ds-pill"
            // Only its place at first, so that nothing below moves.
            style={{ visibility: state.reading === 'quiet' ? 'hidden' : undefined }}
          >
            {state.reading ? 'Reading' : state.silent ? 'Not reachable' : 'Unverified'}
          </span>
        )}
      </div>
      {/* One row in all cases, so that the cursor stays on its button. */}
      <Row field="Account" action={manage}>
        {account ? (
          <>
            {name(state, account.did)}
            <small>
              {state.canManage ? 'Owner' : account.writer ? 'Writer' : 'Read only'} · Owned
              by {name(state, account.space.split('/')[1])}
            </small>
          </>
        ) : (
          <div role="status">
            <strong>
              {state.problem
                ? 'This Space has stopped.'
                : state.reading === 'quiet'
                  ? ''
                  : state.reading
                    ? state.reading === 'slow'
                      ? 'Still reading this Space.'
                      : 'Reading this Space…'
                    : state.silent
                      ? silent.space
                      : 'Cannot verify Space access.'}
            </strong>
            <small>
              {state.problem ??
                (state.reading === 'quiet'
                  ? ''
                  : state.reading
                    ? 'You can stop sharing and disconnect meanwhile.'
                    : state.silent
                      ? silent.tries + ' You can stop sharing and disconnect meanwhile.'
                      : 'Check your account and membership. Sharing may resume when access returns.')}
            </small>
          </div>
        )}
      </Row>
      {awaited(state) && (
        <Row field="Readers">
          <Later reading={state.reading} />
        </Row>
      )}
      {account && (
        <>
          <Row
            field="Readers"
            action={
              <button className="ds-action" onClick={() => open('readers')}>
                View all
              </button>
            }
          >
            {roster.length} verified {roster.length === 1 ? 'reader' : 'readers'}
            <small>
              {few(account.readers, (id) => handle(state, id), 3).join(', ')}
              {roster.length > 3 && ' and ' + others(roster.length - 3)}
            </small>
          </Row>
          {view === 'readers' && (
            <Dialog title="Space readers" close={close} reading>
              <div>
                {account.readers.map((id, i) => (
                  <div key={id} className="ds-item">
                    {roster[i]}
                    {id === account.did ? ' · You' : ''}
                    {id === account.space.split('/')[1] ? ' · Owner' : ''}
                  </div>
                ))}
              </div>
              <p>
                Everyone on this bb server can use this account. All Space readers can see
                shared content. Reader changes pause automatic sharing. New readers may see
                earlier records.
              </p>
            </Dialog>
          )}
        </>
      )}
      {view === 'connection' && <Connection state={state} close={close} />}
    </section>
  )
}

type Group = State['groups'][number]
function Activity({
  state,
  group,
  close,
}: {
  state: State
  group: Group
  close: () => void
}) {
  const navigate = useBbNavigate()
  const account = state.account
  if (!account) return null
  return (
    <Dialog title="Recent activity" close={close} reading>
      <strong>
        {spaceName(account.space)} · {group.name}
      </strong>
      {group.note && <p role="status">{group.note}</p>}
      {group.recent?.map(({ turnKey, state: result, updatedAt, reason, more, removed }) => (
        <div className="ds-line ds-item" key={turnKey}>
          <span>
            {new Date(updatedAt).toLocaleString()} · {result}
            {removed?.length ? <small> Removed: {listKinds(removed)}.</small> : null}
          </span>
          {result === 'skipped' ? (
            <small>{skipNote(reason, more)}</small>
          ) : (
            <button
              className="ds-action"
              onClick={() => {
                close()
                navigate.toPluginPanel(panel, {
                  subPath: route({
                    space: account.space,
                    repo: account.did,
                    collection: projectCollections(account.space)[1],
                    rkey: turnKey + ':r',
                  }),
                })
              }}
            >
              Check history
            </button>
          )}
        </div>
      ))}
      <small>
        Verified means the exact exchange was read back. Check unconfirmed writes before
        sending again. No automatic retries. The filter misses some secrets, so review what
        you share.
      </small>
    </Dialog>
  )
}

function FilterReview({
  state,
  projectId,
  projectName,
  group,
  close,
}: {
  state: State
  projectId: string
  projectName: string
  group: Group
  close: () => void
}) {
  const rpc = useRpc<typeof contract>()
  const [chosen, choose] = useState<Partial<FilterPolicy>>({})
  const policy = { ...readPolicy(group.policy), ...chosen }
  const [busy, saving] = useState(false)
  const [message, report] = useState('')
  const account = state.account
  async function save() {
    if (busy || !account?.writer || !group.enabled) return
    saving(true)
    try {
      const { sectionId } = group
      // Only what was chosen here. Saving the others too could make one looser that
      // somebody made stricter meanwhile. A choice that looks unchanged is sent too,
      // because the stored filter can be another one by now.
      const change = { policy: chosen, consent: true as const }
      const ok = await own(() =>
        rpc.call('filter', { ...account, projectId, sectionId, ...change }),
      )
      if (ok) close()
      else report('Could not save. Check the account, readers and connection.')
    } catch {
      report('Unable to reach bb. Try again.')
    } finally {
      saving(false)
    }
  }
  return (
    <Dialog title="Change filter" close={close}>
      <strong>
        {projectName} · {group.name}
      </strong>
      <p>
        Choose what happens when a new exchange in this section contains one of these. The
        filter misses some secrets, so it is no substitute for care.
      </p>
      {filterKinds.map((kind) => (
        <label key={kind}>
          <span>{kindLabels[kind][0].toUpperCase() + kindLabels[kind].slice(1)}</span>
          <select
            value={policy[kind]}
            disabled={busy}
            onChange={(e) => choose({ ...chosen, [kind]: e.target.value })}
          >
            {modesFor(kind).map((mode) => (
              <option key={mode} value={mode}>
                {modeLabels[mode]}
              </option>
            ))}
          </select>
        </label>
      ))}
      <small>
        Readers see a marker such as [path removed]. This applies to this section on this bb
        server, not to other writers or published copies. An exchange already running is
        skipped.
      </small>
      {message && <p role="alert">{message}</p>}
      <div className="ds-actions">
        <button disabled={busy} onClick={close}>
          Cancel
        </button>
        <button
          className="ds-primary"
          disabled={busy || !Object.keys(chosen).length}
          onClick={save}
        >
          Save filter
        </button>
      </div>
    </Dialog>
  )
}

type Change = 'enable' | 'scope' | 'stop'
export function SharingReview({
  state,
  projectId,
  projectName,
  group,
  change,
  close,
}: {
  state: State
  projectId: string
  projectName: string
  group?: Group
  change: Change
  close: () => void
}) {
  const rpc = useRpc<typeof contract>()
  // Nobody sees a preview of what is shared later, so turning it on is where people agree.
  const asks = change === 'enable' ? state.agreement : undefined
  // A checked box counts for what stood above it. Every read can change that.
  const [checked, mark] = useState<string>()
  // Turning it on shares nothing, so the decision about what is hidden comes right after it.
  const later = change === 'enable' && !asks ? state.returning : undefined
  const shown = [asks?.comesBack?.id ?? later, asks?.text ?? ''].filter(Boolean).join()
  const approved = checked === shown
  const check = (on: boolean) => mark(on ? shown : undefined)
  const [busy, saving] = useState(false)
  const [message, report] = useState('')
  const account = state.account
  const elsewhere = asks && !asks.here
  const consent = change === 'enable' || (change === 'scope' && !group?.anyProject)
  const title =
    change === 'enable'
      ? 'Create shared section'
      : change === 'scope'
        ? 'Change scope'
        : 'Stop sharing?'
  const confirm =
    change === 'enable'
      ? (asks ? 'Agree and create' : 'Create') + ' shared section'
      : change === 'stop'
        ? 'Confirm stop sharing'
        : group?.anyProject
          ? 'Limit to selected project'
          : 'Allow any project in this section'
  async function save() {
    if (busy || (consent && !approved)) return
    saving(true)
    try {
      const ok =
        change === 'stop'
          ? group &&
            (await ownStop(group.sectionId, () =>
              rpc.call('stop', {
                projectId,
                ...(group.space && { sectionId: group.sectionId }),
              }),
            ))
          : account?.writer &&
            (change === 'enable'
              ? !group &&
                (await own(() =>
                  rpc.call('enable', {
                    ...{ ...account, projectId, consent: true },
                    ...(asks && { agrees: asks.terms }),
                    ...(asks?.comesBack && { returns: asks.comesBack.id }),
                  }),
                ))
              : group?.enabled &&
                (await own(() =>
                  rpc.call('scope', {
                    ...account,
                    projectId,
                    sectionId: group.sectionId,
                    anyProject: !group.anyProject,
                    consent: true,
                  }),
                )))
      if (ok) close()
      else report('Could not save. Check the account, readers and connection.')
    } catch {
      report('Unable to reach bb. Try again.')
    } finally {
      saving(false)
      check(false)
    }
  }
  return (
    <Dialog title={title} close={close}>
      <strong>
        {projectName} ·{' '}
        {spaceName(group?.space || account?.space || '') || 'Space unavailable'}
        {group && ' · ' + group.name}
      </strong>
      {account && <p>Current readers · {readers(state).join(', ')}</p>}
      {change === 'stop' ? (
        <p>
          Stop automatic sharing for{' '}
          {group?.anyProject ? 'all projects in this section' : 'this project'}? Published
          copies remain. A message that is still being answered won’t be shared. One that is
          already being sent can still arrive.
        </p>
      ) : consent ? (
        <>
          <p>
            {change === 'enable'
              ? 'This creates an empty section. Only threads from this project in that section and their inheriting children share new eligible prompts and final replies. Other threads stay private.'
              : 'All threads already in this section or moved here will share new eligible prompts and final replies across projects. Children inherit within their own project.'}
          </p>
          <p>
            The first eligible prompt supplies the shared title. No earlier history is
            uploaded. Earlier context may appear in replies. Filters can miss secrets.
          </p>
          {change === 'enable' && (
            <p>
              Filter · {describePolicy(readPolicy())} You can change this for the section
              later.
            </p>
          )}
          {later && (
            <p>
              Sharing stays paused at first. What you shared here before is hidden now, and
              your next shared message would make all of it readable again. You decide about
              that right after this.
            </p>
          )}
          {asks?.comesBack && <ComesBack about={asks.comesBack.about} />}
          {asks && (
            <Agreement
              lead="If you turn on sharing, you also agree to this:"
              text={asks.text}
            />
          )}
          {elsewhere ? (
            <p>
              <AgreeElsewhere
                page={asks.page}
                space={account?.space ?? ''}
                next="you can go on here within about half a minute."
              />
            </p>
          ) : (
            <label className="ds-review">
              <input
                type="checkbox"
                checked={approved}
                disabled={busy}
                onChange={(e) => check(e.target.checked)}
              />
              I verified who can read this Space and want to automatically share these
              exchanges without per-message review.
            </label>
          )}
        </>
      ) : (
        <p>
          Only threads from {projectName} in this section and their inheriting children will
          keep sharing. Published copies remain. A message that is still being answered
          won’t be shared. One that is already being sent can still arrive.
        </p>
      )}
      {message && <p role="alert">{message}</p>}
      <div className="ds-actions">
        <button disabled={busy} onClick={close}>
          Cancel
        </button>
        {elsewhere ? (
          <AgreementLink page={asks.page} className="ds-primary" />
        ) : (
          <button
            className={change === 'stop' ? 'ds-danger' : 'ds-primary'}
            disabled={busy || (consent && !approved)}
            onClick={save}
          >
            {confirm}
          </button>
        )}
      </div>
    </Dialog>
  )
}

// The account's server may have saved it before its answer, or that of bb, got lost.
const unsure =
  'bb can’t tell whether your agreement was saved. If it was, sharing goes on by itself. If this still says that sharing is paused in a minute, try again.'
/** Names in one sentence. */
export const conjunction = (names: string[]) =>
  new Intl.ListFormat('en-GB', { type: 'conjunction' }).format(names)
/** The names of projects, in the order in which bb shows them. */
export function projectNames(
  ids: readonly string[],
  projects: readonly { id: string; name: string }[],
) {
  const known = projects.filter((p) => ids.includes(p.id))
  const gone = ids.filter((id) => !projects.some((p) => p.id === id))
  return conjunction([
    ...known.map((p) => p.name),
    ...gone.map(() => 'an unavailable project'),
  ])
}
// An agreement or a confirmation counts for the account in the whole Space, so this names
// all its projects that wait for it.
function waiting(
  state: State,
  projects: readonly { id: string; name: string }[],
  cause: 'agreement' | 'returning',
) {
  const groups = state.groups.filter((g) => owns(state, g) && g.paused === cause)
  return projectNames(
    groups.map((g) => g.projectId),
    projects,
  )
}
function Unagreed({
  state,
  projects,
  from,
  stop,
}: {
  state: State
  projects: readonly { id: string; name: string }[]
  // What stopping covers: one project, or the section if it is open to all of them.
  from: string
  stop: () => void
}) {
  const rpc = useRpc<typeof contract>()
  const [busy, saving] = useState(false)
  const [message, report] = useState('')
  const [agreed, agreeing] = useState(false)
  const { agreement: asks, target } = state
  const names = waiting(state, projects, 'agreement')
  const back = asks?.comesBack
  if (agreed)
    return (
      <Row field="Status">
        <strong role="status">
          You agreed. Sharing goes on with the next message that the agent gets.
        </strong>
      </Row>
    )
  async function agree() {
    if (busy || !asks || !target) return
    saving(true)
    report('')
    try {
      const said = await rpc.call('agree', {
        ...{ binding: target, agrees: asks.terms },
        ...(back && { returns: back.id }),
      })
      if (said === 'agreed') agreeing(true)
      else if (said === 'unsaved')
        report('Your agreement could not be saved. Sharing stays paused. Try again.')
      else report(unsure)
    } catch {
      report(unsure)
    } finally {
      saving(false)
    }
  }
  return (
    <Row field="Status">
      <div className="ds-stack">
        <strong>Sharing is paused until you agree</strong>
        <p>
          Nothing new is shared from {names}. If you agree, sharing goes on there, also for
          messages that still wait in the queue. And this applies:
        </p>
        {back && <ComesBack about={back.about} />}
        {asks && <Agreement text={asks.text} />}
        {asks && !asks.here && (
          <p>
            <AgreeElsewhere
              page={asks.page}
              space={state.account?.space ?? ''}
              next="sharing goes on by itself within about half a minute, also for messages that still wait in the queue."
            />
          </p>
        )}
        {message && <p role="alert">{message}</p>}
        <div className="ds-line">
          {asks?.here && (
            <button className="ds-primary" disabled={busy} onClick={agree}>
              Agree and go on sharing
            </button>
          )}
          {asks && !asks.here && <AgreementLink page={asks.page} className="ds-primary" />}
          <button disabled={busy} onClick={stop}>
            Stop sharing from {from}…
          </button>
        </div>
      </div>
    </Row>
  )
}

// Hidden records would become readable again with the next exchange, so a person decides.
function Unconfirmed({
  state,
  projects,
  from,
  stop,
}: {
  state: State
  projects: readonly { id: string; name: string }[]
  // What stopping covers: one project, or the section if it is open to all of them.
  from: string
  stop: () => void
}) {
  const rpc = useRpc<typeof contract>()
  const [busy, saving] = useState(false)
  const [message, report] = useState('')
  const [confirmed, confirming] = useState<string>()
  const { returning, target } = state
  // If it comes back once more, this asks once more.
  if (confirmed && (!returning || confirmed === returning))
    return (
      <Row field="Status">
        <strong role="status">
          Confirmed. Sharing goes on with the next message that the agent gets. That message
          makes what you shared before readable again.
        </strong>
      </Row>
    )
  async function confirm() {
    if (busy || !returning || !target) return
    saving(true)
    report('')
    let done = false
    try {
      done = await rpc.call('confirm', { binding: target, returns: returning })
    } catch {}
    if (done) confirming(returning)
    else report('Your answer could not be saved. Sharing stays paused. Try again.')
    saving(false)
  }
  return (
    <Row field="Status">
      <div className="ds-stack">
        <strong>Sharing is paused until you confirm</strong>
        <p>
          Nothing new is shared from {waiting(state, projects, 'returning')}. You can share
          here again, but what you shared here before is hidden now. If you confirm, sharing
          goes on, also for messages that still wait in the queue. Confirming alone shows
          nothing yet. The next message that is shared makes everything you shared here
          before readable again for everyone who can read the Space.
        </p>
        <p>
          To keep it hidden, don’t confirm. Nothing is shared by itself then. Ask the owner
          for read access only, and until you have it, share or change nothing here. After
          that, you can take back single items or your agreement without making anything
          readable.
        </p>
        {message && <p role="alert">{message}</p>}
        <div className="ds-line">
          <button className="ds-primary" disabled={busy} onClick={confirm}>
            Make it readable and go on sharing
          </button>
          <button disabled={busy} onClick={stop}>
            Stop sharing from {from}…
          </button>
        </div>
      </div>
    </Row>
  )
}

function SharingRows({
  state,
  projects,
  projectId,
  projectName,
  group,
  switchTo,
}: {
  state: Seen
  projects: readonly { id: string; name: string }[]
  projectId: string
  projectName: string
  group?: Group
  switchTo?: () => void
}) {
  const account = state.account
  // What was asked for counts only for the account, its readers and the settings that the
  // person saw. Stopping needs none of them, so it stays open when an answer arrives.
  const about = JSON.stringify([
    account,
    ...[group?.space, group?.did, group?.enabled, group?.anyProject, group?.name],
  ])
  const [opened, show] = useState<{ view: Change | 'activity' | 'filter'; about: string }>()
  const open = (view: Change | 'activity' | 'filter') => show({ view, about })
  const close = () => show(undefined)
  const over = opened && (opened.view === 'stop' ? !group : opened.about !== about)
  if (over) close()
  const view = over ? undefined : opened?.view
  const paused = group?.paused ?? (state.problem ? 'stopped' : undefined)
  const unagreed = paused === 'agreement'
  // Its card stands above these rows.
  const readers = asksReaders(state, group)
  const waits = {
    ...{ state, projects, stop: () => open('stop') },
    from: group?.anyProject ? 'this section' : projectName,
  }
  const latest = group?.recent?.find((row) => !unmissed(row.reason))
  const activity =
    group?.note && !group.note.startsWith('Last exchange published.')
      ? group.note
      : latest
        ? latest.state === 'skipped'
          ? skipNote(latest.reason, latest.more)
          : 'Last exchange ' + latest.state
        : group?.note
  if (group && state.target && !owns(state, group))
    return (
      <Row
        field="Destination"
        action={
          switchTo && (
            <button className="ds-action" onClick={switchTo}>
              Switch Space
            </button>
          )
        }
      >
        {spaceName(group.space)} · {group.name}
        <small>
          This project is bound to another Space.{' '}
          {switchTo
            ? 'Switch to its connection to manage sharing.'
            : 'Reconnect that account to manage sharing.'}
        </small>
      </Row>
    )
  return (
    <>
      {group ? (
        <>
          {readers ? null : unagreed ? (
            <Unagreed {...waits} />
          ) : paused === 'returning' ? (
            <Unconfirmed {...waits} />
          ) : (
            <Row
              field="Status"
              action={group.enabled && <span className="ds-pill ds-success">On</span>}
            >
              {/* Always, or a screen reader doesn't say what the answer was. */}
              <div role="status">
                <strong>
                  {group.enabled
                    ? 'Automatic sharing on'
                    : paused === 'section-deleted'
                      ? 'Nothing is shared'
                      : paused
                        ? 'Sharing paused' +
                          (lastChecked(paused) ? ' when we last checked' : '')
                        : state.reading
                          ? unread[state.reading][0]
                          : 'Can’t tell whether this is shared'}
                </strong>
                <small>
                  {group.enabled
                    ? 'New eligible exchanges in ' +
                      group.name +
                      ' and inheriting children.'
                    : paused === 'section-deleted'
                      ? deleted
                      : paused
                        ? because(paused, group.name)
                        : state.reading
                          ? unread[state.reading][1]
                          : state.silent
                            ? silent.project
                            : 'Check the account and the connection to the Space.'}
                </small>
              </div>
              <small>{turnedOn(group.since)}</small>
              {group.confirmed && (
                <small>Readers confirmed {date(group.confirmed.at)}</small>
              )}
            </Row>
          )}
          <Row
            field="Destination"
            action={
              group.enabled &&
              account?.writer && (
                <button className="ds-action" onClick={() => open('scope')}>
                  Change scope
                </button>
              )
            }
          >
            {spaceName(group.space || account?.space || '') || 'Space unavailable'} ·{' '}
            {group.name}
            <small>
              {group.anyProject
                ? 'Any project in this section' +
                  (group.opened ? ' · since ' + date(group.opened.at) : '')
                : 'Only threads of ' + projectName}
            </small>
          </Row>
          <Row
            field="Filter"
            action={
              group.enabled && account?.writer ? (
                <button className="ds-action" onClick={() => open('filter')}>
                  Change filter
                </button>
              ) : (
                // Its room, or the text would get another line when the answer comes.
                awaited(state) && (
                  <span
                    className="ds-action"
                    aria-hidden="true"
                    style={{ visibility: 'hidden' }}
                  >
                    Change filter
                  </span>
                )
              )
            }
          >
            {describePolicy(readPolicy(group.policy))}
            <small>
              Text that looks like one of these. The filter misses some secrets.
            </small>
          </Row>
          {awaited(state) && (
            <Row field="Recent activity">
              <Later reading={state.reading} />
            </Row>
          )}
          {account && (
            <Row
              field="Recent activity"
              action={
                activity && (
                  <button className="ds-action" onClick={() => open('activity')}>
                    View activity
                  </button>
                )
              }
            >
              {activity || 'No recent publication attempts'}
              <small>
                {activity
                  ? 'View publication attempts and their status'
                  : 'The line at the top of a thread says whether your next message is shared, and with whom.'}
              </small>
            </Row>
          )}
          {!readers && !unagreed && paused !== 'returning' && (
            <Row>
              <button className="ds-control" onClick={() => open('stop')}>
                Stop sharing…
              </button>
              <small>Published copies remain after sharing stops.</small>
            </Row>
          )}
        </>
      ) : (
        <Row
          field="Status"
          action={
            account?.writer && (
              <button className="ds-control" onClick={() => open('enable')}>
                Create shared section…
              </button>
            )
          }
        >
          <strong>Sharing off</strong>
          <small>
            {account?.writer
              ? 'Create an empty section to share new exchanges from this project.'
              : !state.reading && 'Ask the Space owner for writer access to share threads.'}
          </small>
        </Row>
      )}
      {view === 'activity' ? (
        group && <Activity state={state} group={group} close={close} />
      ) : view === 'filter' ? (
        group && (
          <FilterReview
            state={state}
            group={group}
            projectId={projectId}
            projectName={projectName}
            close={close}
          />
        )
      ) : view ? (
        <SharingReview
          state={state}
          group={group}
          projectId={projectId}
          projectName={projectName}
          change={view}
          close={close}
        />
      ) : null}
    </>
  )
}

function LookupReview({
  state,
  projectId,
  projectName,
  close,
}: {
  state: State
  projectId: string
  projectName: string
  close: () => void
}) {
  const rpc = useRpc<typeof contract>()
  const [approved, check] = useState(false)
  const [busy, saving] = useState(false)
  const [message, report] = useState('')
  const { target, account } = state
  const writers = account?.writers
  if (!target || !writers) return null
  async function save() {
    if (busy || !approved || !target || !writers) return
    saving(true)
    try {
      const input = {
        on: true as const,
        projectId,
        target,
        writers,
        consent: true as const,
      }
      if (await own(() => rpc.call('lookups', input))) close()
      else report('Could not save. Check the connection and who can write, then try again.')
    } catch {
      report('Unable to reach bb. Try again.')
    } finally {
      saving(false)
      check(false)
    }
  }
  return (
    <Dialog title="Turn on lookups" close={close}>
      <strong>
        {projectName} · {spaceName(target.space)}
      </strong>
      <p>
        Agents in every thread of this project can then read what this Space holds, without
        asking you each time. What they read enters that thread, and so reaches the model
        that runs it.
      </p>
      <p>
        A lookup only reads. The Space gets no title, prompt, question or thread ID from it,
        and it never starts sharing a thread.
      </p>
      <p>
        Who can write to this Space now · {writers.map((id) => name(state, id)).join(', ')}.
        Your agents will read what these accounts write, and what anyone given write access
        later writes. It can be wrong, or try to give your agents instructions.
      </p>
      <p>
        A thread that shares to a different Space can’t look things up here. If you later
        move a thread into a shared section, what it goes on to write about earlier lookups
        can be published there.
      </p>
      <label className="ds-review">
        <input
          type="checkbox"
          checked={approved}
          disabled={busy}
          onChange={(e) => check(e.target.checked)}
        />
        I checked who can write to this Space, and want agents in every thread of this
        project to be able to read it.
      </label>
      {message && <p role="alert">{message}</p>}
      <div className="ds-actions">
        <button disabled={busy} onClick={close}>
          Cancel
        </button>
        <button className="ds-primary" disabled={busy || !approved} onClick={save}>
          Turn on lookups
        </button>
      </div>
    </Dialog>
  )
}

function LookupRow({
  state,
  projectId,
  projectName,
}: {
  state: State
  projectId: string
  projectName: string
}) {
  const rpc = useRpc<typeof contract>()
  const [busy, saving] = useState(false)
  const [failed, fail] = useState(false)
  const { target, account } = state
  const on = state.lookups?.find((row) => row.projectId === projectId)
  const writers = account?.writers
  // The review is about these writers, and about no others.
  const about = JSON.stringify(writers)
  const [reviewed, review] = useState<string>()
  if (reviewed !== undefined && reviewed !== about) review(undefined)
  const reviewing = reviewed !== undefined
  async function stop() {
    if (busy) return
    saving(true)
    try {
      fail(!(await rpc.call('lookups', { on: false, projectId })))
    } catch {
      fail(true)
    } finally {
      saving(false)
    }
  }
  if (!on)
    return (
      <Row
        field="Lookups"
        action={
          target &&
          writers && (
            <button className="ds-control" onClick={() => review(about)}>
              Turn on lookups…
            </button>
          )
        }
      >
        <strong>Lookups off</strong>
        <small>
          Agents in this project can’t read a Space from their threads. This is separate
          from sharing.
        </small>
        {reviewing && (
          <LookupReview
            state={state}
            projectId={projectId}
            projectName={projectName}
            close={() => review(undefined)}
          />
        )}
      </Row>
    )
  return (
    <Row
      field="Lookups"
      action={
        <button className="ds-control" disabled={busy} onClick={stop}>
          Turn off lookups
        </button>
      }
    >
      <strong>Lookups on</strong>
      <small>
        Agents in every thread of this project can read {spaceName(on.space)}. Lookups share
        nothing.
        {writers &&
          on.connectionId === target?.connectionId &&
          ` ${writers.length} ${writers.length === 1 ? 'account' : 'accounts'} can write to it: ${writers.map((id) => name(state, id)).join(', ')}.`}
      </small>
      <small>{turnedOn(on.since)}</small>
      {failed && <small role="alert">Could not turn lookups off. Try again.</small>}
    </Row>
  )
}

export function ProjectSharing({
  state,
  projects,
  selected,
  select,
  switchTo,
}: {
  state: Seen
  projects: readonly { id: string; name: string }[]
  selected?: string
  select?: (id: string) => void
  switchTo?: () => void
}) {
  const group = state.groups.find((g) => g.projectId === selected)
  const projectName = projects.find((p) => p.id === selected)?.name
  return (
    <section className="ds-card" aria-label="Project sharing">
      <div className="ds-card-head">
        <h3>Project sharing</h3>
        {select && projects.length > 0 && (!selected || projects.length > 1) ? (
          <Picker
            label="Local project"
            title={projectName ?? 'Select a project'}
            value={selected}
            select={select}
            choices={projects}
          />
        ) : (
          projectName && <span className="ds-chosen">{projectName}</span>
        )}
      </div>
      {selected ? (
        <>
          {/* Its key leaves the readers out, because it keeps the list that it showed. */}
          {group && !state.reading && (!state.target || owns(state, group)) && (
            <ReadersChanged
              key={JSON.stringify([selected, state.target, group.sectionId])}
              state={state}
              projects={projects}
              group={group}
              projectId={selected}
              projectName={projectName ?? 'Unavailable project'}
            />
          )}
          <SharingRows
            key={JSON.stringify(['rows', selected, state.target, group?.sectionId])}
            state={state}
            projects={projects}
            group={group}
            projectId={selected}
            projectName={projectName ?? 'Unavailable project'}
            switchTo={switchTo}
          />
          <LookupRow
            key={JSON.stringify(['lookups', selected, state.target])}
            state={state}
            projectId={selected}
            projectName={projectName ?? 'Unavailable project'}
          />
        </>
      ) : (
        <Row field="Status">
          <span role="status">
            {projects.length
              ? 'This local project is unavailable.'
              : 'No local projects available.'}
          </span>
        </Row>
      )}
    </section>
  )
}
