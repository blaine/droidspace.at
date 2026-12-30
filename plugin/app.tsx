import { AddMirror, MirrorHeader, resolveMirror } from './mirror.tsx'
import {
  definePluginApp,
  experimental_useSidebarThreads,
  useBbContext,
  useBbNavigate,
  useRpc,
  experimental_Icon as Icon,
} from '@get-bb/plugin-sdk/app'
import { useState, useEffect, useRef } from 'react'
import { ignoresDoubleClicks, useAppeared } from './appeared.ts'
import { UnsharedList, UnsharedTag, useUnshared } from './unshared.tsx'
import { historyReader } from './reader.ts'
import { keeping, useForget, useKept, useShown } from './kept.ts'
import { panel, route, Reader, type Drafts } from './history.tsx'
import { badge } from './decision.tsx'
import { Refused, type ConversationResult } from './conversation.tsx'
import {
  Dialog,
  SpaceAccess,
  SpaceHeading,
  ProjectSharing,
  owns,
  settingsStyles,
} from './settings.tsx'
import type { State, contract } from './server.ts'
import {
  Changes,
  newsLabel,
  noticeStyles,
  useNews,
  useNotices,
  useOpened,
} from './notice.tsx'
import { AboutCopies, copiesOf, readersOf, WhoReads } from './copies.tsx'
import {
  heard,
  labels,
  people,
  says,
  silent,
  type Cause,
  type Mode as Sharing,
} from './says.ts'
import {
  Invitation,
  useInvitation,
  Mode,
  Place,
  Sky,
  onboardingStyles,
  parseInvitation,
  invitationLink,
  invitedToShare,
  type Way,
} from './onboarding.tsx'

const styles = `
.ds-hub{font-size:14px;line-height:1.48;height:100%;overflow:auto;overflow-wrap:anywhere;color:var(--foreground)}
.ds-own{display:contents}
.ds-stack{display:grid;grid-template-columns:minmax(0,1fr);gap:12px}
.ds-line{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.ds-hub :is(p,h2,h3){margin:0}
.ds-hub h2{font-size:19px;line-height:1.24;letter-spacing:-.025em;font-weight:650}
.ds-hub small,.ds-preview{font-size:12px;color:var(--muted-foreground)}
.ds-hub :where(button,select,textarea,input:not([type=checkbox])){font:inherit;border:1px solid var(--border);border-radius:8px;padding:6px 10px;max-width:100%;background:transparent;color:inherit}
.ds-hub :is(textarea,input:not([type=checkbox])){box-sizing:border-box;width:100%;padding:10px 12px}
.ds-hub fieldset{min-width:0}
.ds-hub :where(label){display:grid;grid-template-columns:minmax(0,1fr);gap:6px}
.ds-hub :is(select,textarea,input:not([type=checkbox])){border-color:color-mix(in oklab,var(--foreground) 40%,var(--muted-foreground));background:var(--background)}
.ds-hub :is(button,summary){cursor:pointer;font-size:13px;font-weight:550}
.ds-hub :is(button:hover,button[aria-pressed=true]){background:var(--muted)}
.ds-hub button:disabled{cursor:default;opacity:.5}
.ds-hub :focus-visible{outline:2px solid var(--primary);outline-offset:2px}
.ds-hub summary{padding:6px 0}
.ds-hub a,.ds-hub button.ds-link{text-decoration:underline;text-underline-offset:3px}
.ds-hub button.ds-link{border:0;padding:2px;text-align:left}
.ds-hub a.ds-connect{display:block;text-align:center;background:var(--foreground);color:var(--background);border-radius:9px;padding:12px;text-decoration:none;font-weight:600}
.ds-code{font:600 19px ui-monospace,monospace;letter-spacing:.14em}
.ds-box{border:1px solid var(--border);border-radius:12px;padding:14px}
.ds-hub .ds-agreement{gap:8px;border-left:3px solid var(--muted-foreground);padding-left:12px}
.ds-hub .ds-away{display:block;width:fit-content;margin-top:8px;font-weight:550}
${badge}
.ds-hub button.ds-row{box-sizing:border-box;border:0;border-top:1px solid var(--border);border-radius:0;display:grid;gap:4px;width:100%;text-align:left;padding:13px 6px;grid-template-columns:minmax(0,1fr)}
.ds-row b{flex:1;min-width:110px;font-size:14px}
.ds-hub .ds-filters{gap:3px}
.ds-incoming-row{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:0 12px;border-top:1px solid var(--border)}
.ds-hub .ds-incoming-row button.ds-row{border:0;padding:16px 0}
.ds-incoming-row .ds-row b{font-size:15px;line-height:21px}
.ds-incoming-row .ds-preview{color:var(--muted-foreground);font-size:13px;line-height:19px}
.ds-incoming-row .ds-line{gap:4px 8px}
.ds-hub button.ds-watch{display:inline-flex;gap:6px;align-items:center;justify-content:center;min-width:102px}
.ds-hub .ds-watch[data-watching=true]{color:var(--foreground);border-color:transparent;background:var(--muted)}
.ds-hub .ds-watch[data-watching=true]:hover{border-color:var(--ds-outline)}
.ds-watch-project .ds-picker{width:100%;justify-content:space-between}
.ds-incoming-row .ds-local{grid-column:1/-1;justify-self:start;margin-top:-10px}
@container ds-panel (max-width:460px){
 .ds-incoming-row{gap:0 8px}
 .ds-incoming-row .ds-row b{min-width:0;flex-basis:100%}
 .ds-hub button.ds-watch{padding:7px 9px;min-width:0}
 .ds-tab-row .ds-outgoing small{display:block}
}
.ds-hub .ds-filters button{padding:6px;font-size:12px}
.ds-preview{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:400}
.ds-record{display:grid;gap:9px;grid-template-columns:minmax(0,1fr);padding:14px 2px}
.ds-record.user,.ds-record.git{background:var(--muted);border-radius:12px;padding:14px}
.ds-record time{font-variant-numeric:tabular-nums}
.ds-hub .ds-said:empty{position:absolute}
.ds-words{white-space:pre-wrap;max-height:15em;overflow:auto}
.ds-hub .ds-more{display:flex;justify-content:center;align-items:center;gap:8px;border-top:2px solid var(--muted-foreground);padding-top:2px;visibility:hidden}
.ds-hub .ds-more[data-more=true]{visibility:visible}
.ds-hub .ds-more::after{content:'';box-sizing:border-box;width:8px;height:8px;margin-top:-4px;border:solid;border-width:0 2px 2px 0;transform:rotate(45deg)}
.ds-end{display:grid;gap:8px;grid-template-columns:minmax(0,1fr);border-top:1px solid var(--border);padding:14px 2px;font-size:13px;color:var(--muted-foreground)}
.ds-end :is(h3,b,button){color:var(--foreground)}
.ds-end h3{font-size:13px;font-weight:650}
.ds-hub .ds-outgoing{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:0 8px;margin-left:auto}
.ds-hub .ds-outgoing-list{max-height:42vh;overflow:auto}
.ds-hub .ds-outgoing-list button{display:grid;gap:3px;text-align:left;border:0;border-radius:0;border-top:1px solid var(--border);width:100%;padding:10px 4px;overflow-wrap:anywhere}
.ds-hub .ds-outgoing-list button:hover{text-decoration:underline}
${settingsStyles}
${noticeStyles}
${onboardingStyles}
`
// Tab storage holds a short-lived transfer proof or an opaque server pairing ID.
// The setup link, sign-in URL, identity and roster never go into storage.
const pairingKey = 'droidspace.pair.v1'
let volatileId = ''
// Only the owner's read names the accounts, and only the first few.
function former(
  { total, about, accounts }: { total: number; about: string; accounts?: string[] },
  names: Record<string, string | null | undefined>,
) {
  const more =
    accounts && total > accounts.length ? [`and ${total - accounts.length} more`] : []
  return [about, ...(accounts ?? []).map((did) => names[did] || did), ...more].join(' · ')
}
function pendingPair() {
  try {
    return window.sessionStorage.getItem(pairingKey) || volatileId
  } catch {
    return volatileId
  }
}
function rememberPair(id: string) {
  volatileId = id
  try {
    if (id) window.sessionStorage.setItem(pairingKey, id)
    else window.sessionStorage.removeItem(pairingKey)
  } catch {
    /* Storage disabled. Panel remounts still work until a full reload. */
  }
}
// The tab retains its token. Only a challenge goes into the new tab’s fragment.
function pairHost() {
  return /^https:\/\/[a-z0-9-]+\.getbb\.app$/.test(window.location.origin)
    ? window.location.hostname
    : 'local-bb'
}
const transferKey = 'droidspace.transfer.v1'
type Transfer = { proof: string; until: number; match: string }
function pendingTransfer(): Transfer | null {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(transferKey) ?? 'null')
    if (
      value?.until > Date.now() &&
      typeof value.proof === 'string' &&
      value.proof.startsWith(pairHost() + ':')
    )
      return value
    window.sessionStorage.removeItem(transferKey)
  } catch {}
  return null
}
function saveTransfer(value: Transfer | null) {
  try {
    if (value) window.sessionStorage.setItem(transferKey, JSON.stringify(value))
    else window.sessionStorage.removeItem(transferKey)
  } catch {}
}
function hex(bytes: Uint8Array) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}
type ConnectedSpace = {
  space: string
  identifier: string
  created?: boolean
  direct?: boolean
}
type PairProps = {
  saved?: State['saved']
  onConnected?: (space: ConnectedSpace) => void
  initial?: Way
  project?: string
  incoming?: string
}
function SavedSignIn({
  entry,
  onConnected,
}: {
  entry: NonNullable<State['saved']>[number]
  onConnected?: PairProps['onConnected']
}) {
  const rpc = useRpc<typeof contract>()
  const [review, setReview] = useState<{
    token: string
    readers: string[]
    writer: boolean
    manage?: boolean
    handles: Record<string, string>
  }>()
  const [busy, pending] = useState(false)
  const [error, fail] = useState(false)
  const [removing, setRemoving] = useState(false)
  useAppeared(review ?? removing)
  async function run(action: 'review' | 'forget' | 'confirm') {
    if (busy) return
    pending(true)
    fail(false)
    try {
      const result = await rpc.call(
        'reconnect',
        action === 'confirm'
          ? { action, id: entry.id, token: review!.token }
          : { action, id: entry.id },
      )
      if (!result) throw Error()
      setReview(typeof result === 'object' ? result : undefined)
      if (action === 'confirm') onConnected?.(entry)
    } catch {
      fail(true)
      setReview(undefined)
    } finally {
      pending(false)
    }
  }
  return (
    <div className="ds-box ds-stack">
      <b>{entry.space.split('/').at(-1)} · Saved sign-in</b>
      {review ? (
        <>
          <p>
            {review.handles[entry.identifier] || entry.identifier} ·{' '}
            {review.manage ? 'Owner' : review.writer ? 'Writer' : 'Reader'} · Owned by{' '}
            {review.handles[entry.space.split('/')[1]] || entry.space.split('/')[1]}
          </p>
          <p>
            Current readers ·{' '}
            {review.readers.map((id) => review.handles[id] || id).join(', ')}
          </p>
          <small>
            Everyone on this bb server may gain access.{' '}
            {review.manage && 'This includes managing members. '}Sharing stays off.
          </small>
          <button disabled={busy} onClick={() => run('confirm')}>
            {review.manage ? 'Reconnect with owner access' : 'Reconnect this Space'}
          </button>
          <button disabled={busy} onClick={() => setReview(undefined)}>
            Cancel
          </button>
        </>
      ) : (
        <>
          <button disabled={busy} onClick={() => run('review')}>
            Review saved access
          </button>
          {removing ? (
            <>
              <p>
                This leaves the local sign-in on disk. Revoke access at your account
                provider to end it.
              </p>
              <button disabled={busy} onClick={() => run('forget')}>
                Remove from this list
              </button>
              <button disabled={busy} onClick={() => setRemoving(false)}>
                Cancel
              </button>
            </>
          ) : (
            <button disabled={busy} onClick={() => setRemoving(true)}>
              Remove shortcut…
            </button>
          )}
        </>
      )}
      {error && (
        <p role="alert">Couldn’t verify saved access. Review again or sign in below.</p>
      )}
    </div>
  )
}
const setupProblems: Record<string, string> = {
  declined: 'You cancelled sign-in. Continue when you’re ready.',
  mismatch:
    'That account doesn’t match. Check the handle and select the right account at sign-in.',
  membership:
    'This account can’t access the Space with that role. Check the handle or ask the owner for an updated invitation.',
  stopped:
    'Nobody can read this Space now, because its owner shared too much. Only its owner can change that, with droidspace withdraw list. Connect again after that.',
  console:
    'The web console has to be updated first. It doesn’t know a permission that bb asks for. If it was just updated, try again later.',
  conflict: 'Check existing Spaces or finish the other setup on this server.',
  expired: 'Setup timed out. Continue again when you’re ready.',
  denied:
    'Sign-in wasn’t completed or access didn’t match. Check the account and try again.',
  interrupted:
    'Creation may have completed. Retry with the same name to check the Space before connecting.',
  error: 'Couldn’t connect. Check the account and your connection, then try again.',
}
// The names of what somebody fills in here.
const pairing = {
  way: 'pair way',
  key: 'pair key',
  handle: 'pair handle',
  invitation: 'pair invitation',
  link: 'pair link',
  manual: 'pair manual',
}
function PairDevice({
  onConnected,
  saved,
  initial = 'picker',
  project = '',
  incoming = '',
}: PairProps) {
  const [way, choose] = useKept<Way>(pairing.way, initial)
  const [key, setKey] = useKept(pairing.key, () =>
    project
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .replace(/^[-_]+|[-_]+$/g, '')
      .slice(0, 63),
  )
  const [handle, setHandle] = useKept(pairing.handle, '')
  const [invitation, setInvitation] = useKept(pairing.invitation, incoming)
  const entry = parseInvitation(invitation.trim())
  const creating = way === 'create'
  const valid = /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.test(key)
  const title = (creating ? key : entry?.space.split('/').at(-1)) || 'your team'
  const [names, setNames] = useState<Record<string, string>>({})
  const rpc = useRpc<typeof contract>()
  useEffect(() => {
    if (!entry || way !== 'join') return
    let live = true
    void rpc
      .call('pair', { action: 'describe', space: entry.space })
      .then(({ handles }) => {
        if (live && handles) setNames((old) => ({ ...old, ...handles }))
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [entry?.space, way])
  const [link, setLink] = useKept(pairing.link, '')
  const [manual, setManual] = useKept(pairing.manual, false)
  const [transfer, setTransfer] = useState(pendingTransfer)
  // Undefined is still loading. Only offer the fallback form once setup fails
  // or the user explicitly selects it.
  const [launch, setLaunch] = useState<{ proof: string; href: string } | null>()
  const hosted = pairHost() !== 'local-bb'
  useEffect(() => {
    if (transfer || way !== 'picker') return
    let live = true
    async function prepare() {
      if (!hosted) {
        const { local } = await rpc.call('pair', { action: 'local' })
        if (!local || !/^[a-f0-9]{64}$/.test(local.challenge)) return null
        return {
          proof: local.token,
          href: 'https://droidspace.at/pair/connect#request=local-bb:' + local.challenge,
        }
      }
      if (!globalThis.crypto?.subtle) return null
      const proof =
        window.location.hostname + ':' + hex(crypto.getRandomValues(new Uint8Array(32)))
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(proof))
      return {
        proof,
        href:
          'https://droidspace.at/pair/connect#request=' +
          window.location.hostname +
          ':' +
          hex(new Uint8Array(hash)),
      }
    }
    void prepare()
      .catch(() => null)
      .then((result) => {
        if (!live) return
        setLaunch(result)
        if (!result) setManual(true)
      })
    return () => {
      live = false
    }
  }, [hosted, transfer, way])
  function clearTransfer() {
    saveTransfer(null)
    setTransfer(null)
  }
  function cancelTransfer() {
    if (transfer)
      void rpc.call('pair', { action: 'stopWatch', proof: transfer.proof }).catch(() => {})
    clearTransfer()
  }
  const [busy, setBusy] = useState(false)
  const [id, setId] = useState(pendingPair)
  const [stage, setStage] = useState(id ? 'resuming' : 'start')
  useAppeared([stage, manual, !!transfer].join())
  const inFlight = useRef(false)
  const [details, setDetails] = useState<{
    identifier: string
    space: string
    role: string
    profile: string
    service: string
  }>()
  const [url, setUrl] = useState('')
  const [readers, setReaders] = useState<string[]>([])
  async function send(
    action:
      | 'claim'
      | 'collect'
      | 'resume'
      | 'begin'
      | 'poll'
      | 'approve'
      | 'cancel'
      | 'create'
      | 'join'
      | 'createAndConnect',
  ) {
    if (inFlight.current) return
    if (action === 'collect' && (!transfer || transfer.until <= Date.now())) {
      cancelTransfer()
      setStage('expired')
      return
    }
    if (action === 'claim') cancelTransfer()
    inFlight.current = true
    setBusy(true)
    // Reserve a tab in the click handler. If blocked, keep a real link in bb.
    let tab: Window | null = null
    if (action === 'create' || action === 'join') {
      try {
        tab = window.open('about:blank', '_blank')
        if (tab) {
          tab.opener = null
          tab.document.title = 'Opening your account provider…'
          tab.document.body.textContent = 'Opening your account provider…'
        }
      } catch {
        tab = null
      }
    }
    try {
      const result = await rpc.call(
        'pair',
        action === 'create'
          ? { action, key, handle: handle.trim() }
          : action === 'join'
            ? { action, ...entry!, handle: handle.trim() }
            : action === 'claim'
              ? { action, link: link.trim() }
              : action === 'collect'
                ? { action, proof: transfer!.proof }
                : { action, id },
      )
      if (tab && result.stage === 'login' && result.url) {
        try {
          tab.location.replace(result.url)
          tab = null
        } catch {}
      }
      if (action === 'collect') {
        if (result.stage === 'waiting' || result.stage === 'retry') return
        clearTransfer()
      }
      setLink('')
      if (result.handles) setNames((old) => ({ ...old, ...result.handles }))
      if (result.stage === 'retry') {
        setStage(id ? 'retry' : 'error')
        return
      }
      if (result.id) {
        setId(result.id)
        rememberPair(result.id)
      } else if (
        [
          'error',
          'expired',
          'membership',
          'stopped',
          'console',
          'declined',
          'mismatch',
          'denied',
          'interrupted',
          'cancelled',
          'manual',
          'connected',
        ].includes(result.stage)
      ) {
        if (pendingPair() === id) rememberPair('')
        setId('')
      }
      if (result.stage === 'connected' && details)
        onConnected?.({
          space: details.space,
          identifier: details.identifier,
          created: action === 'createAndConnect',
          direct: way !== 'picker',
        })
      if (result.direct && result.details) {
        const d = result.details
        if (d.role === 'owner') {
          choose('create')
          setKey(d.space.split('/').at(-1)!)
        } else {
          choose('join')
          setInvitation(invitationLink({ space: d.space, role: d.role }))
        }
        if (result.handles?.[d.identifier]) setHandle(result.handles[d.identifier])
      }
      if (result.details) setDetails(result.details)
      if (result.readers) setReaders(result.readers)
      setUrl(result.url ?? '')
      setStage(
        result.stage === 'cancelled'
          ? 'start'
          : action === 'collect' && result.stage === 'review'
            ? 'preparing'
            : result.stage,
      )
    } catch {
      if (action === 'collect') return
      setStage(id ? 'retry' : 'error')
    } finally {
      tab?.close()
      inFlight.current = false
      setBusy(false)
    }
  }
  useEffect(() => {
    if (stage === 'resuming') void send('resume')
    if (stage === 'preparing') void send('begin')
    if (stage !== 'login' && (!transfer || id)) return
    const check = () => void send(stage === 'login' ? 'poll' : 'collect')
    const visible = () => {
      if (!document.hidden) check()
    }
    const interval =
      transfer || way !== 'picker' ? window.setInterval(visible, 3000) : undefined
    window.addEventListener('focus', check)
    window.addEventListener('pageshow', visible)
    document.addEventListener('visibilitychange', visible)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener('focus', check)
      window.removeEventListener('pageshow', visible)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [stage, id, transfer, way])
  if (stage === 'preparing' || stage === 'resuming' || stage === 'connected') return null
  if (stage === 'retry' || stage === 'recheck')
    return (
      <>
        <p role="alert">
          {stage === 'recheck'
            ? 'Access changed or couldn’t be confirmed. We’ll check the Space and readers again before connecting.'
            : 'Couldn’t check setup. Check your connection and resume within three minutes of starting.'}
        </p>
        <button disabled={busy} onClick={() => send('resume')}>
          {stage === 'recheck' ? 'Review access again' : 'Resume setup'}
        </button>
        <button disabled={busy} onClick={() => send('cancel')}>
          Cancel
        </button>
      </>
    )
  const connection =
    details &&
    JSON.stringify({
      profile: details.profile,
      ...(details.role === 'owner' && { manage: true }),
      identifier: details.identifier,
      space: details.space,
    })
  if (stage === 'manual')
    return (
      <p>
        Profile saved. To connect, check the current settings first. Paste this into Private
        project connection only if it is empty. <code>{connection}</code>
      </p>
    )
  const modes = (
    <Mode
      value={way}
      change={(v) => {
        if (!busy) {
          choose(v)
          setStage('start')
          setManual(false)
          setLink('')
        }
      }}
    />
  )
  if (stage === 'start' || setupProblems[stage]) {
    if (way !== 'picker' && !transfer)
      return (
        <section className="ds-light">
          {modes}
          <Sky name={title} guest={!creating} />
          <Place>{creating ? 'Owner access' : 'Private invitation'}</Place>
          <h2>
            {creating ? 'A Space for ' : entry ? 'Connect ' : 'Join '}
            <em>
              {!creating && !entry ? 'a Space' : title}
              {creating ? '.' : '?'}
            </em>
          </h2>
          {setupProblems[stage] && <p role="alert">{setupProblems[stage]}</p>}
          <form
            className="ds-stack"
            onSubmit={(e) => {
              e.preventDefault()
              if (handle.trim() && (creating ? valid : entry))
                void send(creating ? 'create' : 'join')
            }}
          >
            {creating ? (
              <label>
                Space name
                <input
                  data-field="space"
                  value={key}
                  required
                  maxLength={63}
                  spellCheck={false}
                  disabled={busy}
                  onChange={(e) => setKey(e.target.value)}
                  placeholder="Firefly"
                />
                <small>
                  {valid
                    ? 'Use a non-sensitive name. You’ll confirm creation after sign-in.'
                    : 'Start with a letter or number. Use letters, numbers, - or _.'}
                </small>
              </label>
            ) : entry ? (
              <div className="ds-access">
                <b>
                  {entry.role === 'writer'
                    ? 'Writer · Read and contribute'
                    : 'Reader · View only'}
                </b>
                <br />
                Owned by {names[entry.space.split('/')[1]] || entry.space.split('/')[1]}
                {entry.role === 'writer' && (
                  <p style={{ marginTop: 8 }}>{invitedToShare}</p>
                )}
                <br />
                <button
                  type="button"
                  className="ds-action"
                  disabled={busy}
                  onClick={() => setInvitation('')}
                >
                  Change invitation
                </button>
              </div>
            ) : (
              <label>
                Invitation link
                <input
                  type="password"
                  autoComplete="off"
                  required
                  maxLength={4096}
                  disabled={busy}
                  data-field="invitation"
                  value={invitation}
                  onChange={(e) => setInvitation(e.target.value)}
                  placeholder="Paste a Droidspace invitation"
                />
                {invitation && <small>Paste the full invitation from droidspace.at.</small>}
              </label>
            )}
            <label>
              Your AT Protocol handle
              <input
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={254}
                required
                data-field="handle"
                value={handle}
                disabled={busy}
                placeholder="@you.example.org"
                onChange={(e) => setHandle(e.target.value)}
              />
            </label>
            <p>
              Anyone using this bb server could{' '}
              {creating
                ? 'use your owner access to manage members and read and contribute to this Space.'
                : entry?.role === 'writer'
                  ? 'read and contribute as you.'
                  : 'read as you.'}{' '}
              Connecting leaves automatic sharing off.
            </p>
            <button
              className="ds-primary"
              disabled={busy || !handle.trim() || !(creating ? valid : entry)}
            >
              {busy
                ? 'Opening sign-in…'
                : 'Continue' +
                  (handle.trim() ? ' as @' + handle.trim().replace(/^@/, '') : '') +
                  ' ↗'}
            </button>
          </form>
          {(creating || entry) && (
            <a
              className="ds-action"
              href={
                creating
                  ? 'https://droidspace.at/' + (valid ? '#create=' + key : '')
                  : invitationLink(entry!)
              }
              target="_blank"
              rel="noopener noreferrer"
            >
              {creating ? 'Create on the web instead' : 'Back to invitation'}
            </a>
          )}
        </section>
      )
    return (
      <>
        {!transfer && launch !== undefined && modes}
        {!transfer &&
          saved?.map((entry) => (
            <SavedSignIn key={entry.id} entry={entry} onConnected={onConnected} />
          ))}
        {stage === 'conflict' && (
          <p role="status">
            This account and Space or its profile is already configured. Check the Space
            picker above. No settings changed.
          </p>
        )}
        {stage === 'expired' && (
          <p role="alert">Setup expired or was interrupted. Start again below.</p>
        )}
        {stage !== 'conflict' && stage !== 'expired' && setupProblems[stage] && (
          <p role="alert">{setupProblems[stage]}</p>
        )}
        {transfer ? (
          <>
            <p role="status">
              For {window.location.hostname}, enter or match{' '}
              <strong>{transfer.match}</strong> in Droidspace, then return here. Waiting for
              your Space…
            </p>
            <button disabled={busy} onClick={() => send('collect')}>
              Check now
            </button>
            <button disabled={busy} onClick={cancelTransfer}>
              Cancel setup
            </button>
          </>
        ) : (
          !manual &&
          launch && (
            <>
              <p>
                Read your team’s conversations and decisions here. Sharing your threads
                stays off until it is turned on for a project.
              </p>
              <div className="ds-box">
                <small>Pairing code for {window.location.hostname}</small>
                <div className="ds-code">{launch.href.slice(-6)}</div>
                <small>
                  {hosted
                    ? 'Keep this code handy if your browser asks for it.'
                    : 'Enter this code on droidspace.at. Only continue on a bb server and network you trust.'}
                </small>
              </div>
              <a
                className="ds-connect"
                href={launch.href + '&flow=2'}
                target="_blank"
                rel="noopener"
                referrerPolicy={hosted ? 'origin' : 'no-referrer'}
                onClick={(e) => {
                  if (busy) {
                    e.preventDefault()
                    return
                  }
                  const request = {
                    proof: launch.proof,
                    until: Date.now() + 180000,
                    match: launch.href.slice(-6),
                  }
                  void rpc
                    .call('pair', { action: 'watch', proof: request.proof })
                    .catch(() => {})
                  saveTransfer(request)
                  setTransfer(request)
                  setLaunch(undefined)
                  setStage('start')
                }}
              >
                Choose a Space ↗
              </a>
              <small>
                Sign in on droidspace.at, then return here to review who has access.
              </small>
            </>
          )
        )}
        {!transfer &&
          (launch !== undefined || manual) &&
          (launch && !manual ? (
            <button className="ds-action" onClick={() => setManual(true)}>
              Use a private setup link
            </button>
          ) : (
            <>
              <strong>Use a private setup link</strong>
              <p>
                Open{' '}
                <a href="https://droidspace.at" target="_blank" rel="noopener noreferrer">
                  Droidspace ↗
                </a>{' '}
                and choose a Space. Copy its private setup link from Connect bb. Keep it out
                of chat.
              </p>
              <label>
                Setup link{' '}
                <input
                  type="password"
                  autoComplete="off"
                  data-field="link"
                  value={link}
                  onChange={(e) => setLink(e.target.value)}
                />
              </label>
              {/^https:\/\/[a-z0-9.-]+\/#bb=[a-f0-9]{64}$/.test(link.trim()) && (
                <p>
                  Contact {link.trim().split('/#')[0]} only if you trust this server with
                  project data.
                </p>
              )}
              <button disabled={busy || !link.trim()} onClick={() => send('claim')}>
                Review connection
              </button>
              {launch && (
                <button
                  disabled={busy}
                  onClick={() => {
                    setManual(false)
                    setLink('')
                  }}
                >
                  Back to Space picker
                </button>
              )}
            </>
          ))}
      </>
    )
  }
  if (way !== 'picker' && details) {
    const name = details.space.split('/').at(-1)!
    const owner = details.space.split('/')[1]
    const label = (did: string) => names[did] || did
    return (
      <section className="ds-light">
        <Sky name={name} guest={details.role !== 'owner'} />
        <Place>
          {name} · {details.role}
        </Place>
        {stage === 'login' ? (
          <>
            <h2>
              One visit to <em>{new URL(url).hostname}.</em>
            </h2>
            <p>
              Approve access as {label(details.identifier)} and return here. We’ll check
              automatically for three minutes.
            </p>
            <a className="ds-primary" href={url} target="_blank" rel="noopener noreferrer">
              Open sign-in ↗
            </a>
            <button onClick={() => send('poll')} disabled={busy}>
              Check approval
            </button>
          </>
        ) : (
          <>
            <h2>
              {stage === 'create' ? 'Create ' : 'Connect '}
              <em>{name}?</em>
            </h2>
            <div className="ds-access">
              <b>
                {label(details.identifier)} · {details.role}
              </b>
              <br />
              <small>{details.service}</small>
              <br />
              Space owner · {label(owner)}
            </div>
            {stage === 'create' ? (
              <p>You’ll start as the only member of this private Space.</p>
            ) : (
              <div>
                <b>
                  {details.role === 'owner' ? 'This Space already exists. ' : ''}Current
                  readers
                </b>
                {readers.map((did) => (
                  <div key={did}>
                    {label(did)}
                    {did === owner ? ' · Owner' : ''}
                    {did === details.identifier ? ' · You' : ''}
                  </div>
                ))}
              </div>
            )}
            <p>
              Anyone on {window.location.host} could use your {details.role} access
              {details.role === 'owner' ? ', including managing members' : ''}. Your threads
              stay private. Automatic sharing stays off.
            </p>
            <button
              className="ds-primary"
              disabled={busy}
              onClick={() => send(stage === 'create' ? 'createAndConnect' : 'approve')}
            >
              {busy
                ? 'Connecting…'
                : stage === 'create'
                  ? 'Create & connect →'
                  : 'Connect to bb →'}
            </button>
          </>
        )}
        <button disabled={busy} className="ds-action" onClick={() => send('cancel')}>
          {stage === 'login' ? 'Cancel' : 'Change details'}
        </button>
      </section>
    )
  }
  return (
    <>
      <h2>{details?.space.split('/').at(-1)}</h2>
      <p>
        {details?.role} · {names[details?.identifier ?? ''] || details?.identifier} ·{' '}
        {details?.service}
      </p>
      <p>
        Space owner ·{' '}
        {names[details?.space.split('/')[1] ?? ''] || details?.space.split('/')[1]}
      </p>
      <p>
        Everyone on this bb server may gain access. Connecting does not enable sharing.
        Existing projects keep their destinations.
      </p>
      {stage === 'review' && (
        <button disabled={busy} onClick={() => send('begin')}>
          Prepare sign-in
        </button>
      )}
      {stage === 'login' && url && (
        <>
          <p>
            <a href={url} target="_blank" rel="noopener noreferrer">
              Sign in at {new URL(url).hostname}
            </a>
          </p>
          <p>
            Return to bb within three minutes of starting setup. We’ll check sign-in here.
            Review the readers before connecting.
          </p>
          <button disabled={busy} onClick={() => send('poll')}>
            Check approval
          </button>
        </>
      )}
      {stage === 'approve' && (
        <>
          <p>Current readers</p>
          <ul>
            {readers.map((reader) => (
              <li key={reader}>{names[reader] || reader}</li>
            ))}
          </ul>
          <button disabled={busy} onClick={() => send('approve')}>
            Connect this bb server
          </button>
        </>
      )}
      <button disabled={busy} onClick={() => send('cancel')}>
        Cancel
      </button>
    </>
  )
}

// A link to a record has the Space in it.
function spaceIn(path: string): unknown {
  try {
    return JSON.parse(path).space
  } catch {}
}

// The keys of the project cards. One that stays, stays the same card, or its open window would
// close: also if it was one of several before, and whichever project counts as chosen. Where
// one card stands alone, choosing another project keeps the card and the keyboard in it.
function useCards() {
  const kept = useRef({
    alone: false,
    keys: new Map<string | undefined, number>(),
    last: 0,
  })
  return (ids: (string | undefined)[], alone: boolean) => {
    const before = kept.current
    let { last } = before
    const only = alone && before.alone ? [...before.keys.values()][0] : undefined
    const keys = new Map(ids.map((id) => [id, before.keys.get(id) ?? only ?? ++last]))
    kept.current = { alone, keys, last }
    return [...keys]
  }
}

export default definePluginApp((app) => {
  const useReader = historyReader()
  type Reader = ReturnType<typeof useReader>
  function useData(input?: Pick<Sidebar, 'threads'>) {
    const read = useReader()
    const { threads } = experimental_useSidebarThreads()
    return visibility(read, input ? input.threads : threads, useOpened())
  }
  type Sidebar = ReturnType<typeof experimental_useSidebarThreads>
  // Two sources: what is turned on, which bb knows itself, and what the Spaces answer
  // about access. Where nothing is turned on, no Space has to answer.
  function visibility(
    { views, wait, on, stale }: Reader,
    threads: Sidebar['threads'],
    opened?: ReturnType<typeof useOpened>,
  ) {
    const all = new Map(threads.map((t) => [t.id, t]))
    // What came with the Spaces counts only once all have answered.
    const unread = wait ?? views?.find((v) => v.wait)?.wait
    const groups =
      on && !stale ? on.groups : unread ? undefined : views?.flatMap((v) => v.groups)
    return (id: string, projectId: string) => {
      const mirror = resolveMirror(views, id, projectId)
      const isMirror = !!mirror || all.get(id)?.providerId === 'droidspace-mirror'
      let ancestor = all.get(id)
      const visited = new Set<string>()
      while (
        ancestor &&
        ancestor.projectId === projectId &&
        !ancestor.sectionId &&
        ancestor.parentThreadId &&
        !visited.has(ancestor.id)
      ) {
        visited.add(ancestor.id)
        ancestor = all.get(ancestor.parentThreadId)
      }
      const placement =
        ancestor?.projectId === projectId && ancestor.sectionId
          ? groups?.find((g) => g.sectionId === ancestor?.sectionId)
          : undefined
      const section = placement ?? groups?.find((g) => g.projectId === projectId)
      const state = section
        ? views?.find((v) => owns(v, section))
        : (views?.find((v) => v.history?.forThread({ id, projectId })) ?? views?.[0])
      const copies = copiesOf(views, { id, projectId }, state, !views && wait === 'reading')
      const account = state?.status === 'connected' ? state.account : null
      const nameOf = (did: string) => {
        const name = state?.handles?.[did]
        return name && !/did:/i.test(name) ? name : undefined
      }
      const history =
        account && state?.history?.space === account.space ? state.history : null
      const known = history?.forThread({ id, projectId })
      // What only the Space can say about a thread that is in the shared section.
      function access(inherited: boolean): [Sharing, Cause?] {
        const live = state?.groups.find((g) => g.sectionId === section?.sectionId)
        const paused = live?.paused ?? section?.paused
        if (paused) return ['Paused', paused]
        if (state?.problem) return ['Paused', 'stopped']
        const unread = state?.wait ?? wait
        if (unread === 'reading') return ['Checking']
        if (unread) return ['Unknown', unread]
        if (!account) return ['Unknown', 'space']
        if (!account.writer) return ['Paused', 'writer']
        if (!live?.enabled) return ['Unknown', 'changing']
        return [inherited ? 'Inherited' : 'Auto']
      }
      function sharing(): [Sharing, Cause?] {
        if (all.get(id)?.isArchived) return ['Local']
        if (!groups)
          return unread === 'reading' || !unread ? ['Checking'] : ['Unknown', unread]
        if (!section)
          return groups.some((g) => g.anyProject) && (!ancestor || visited.has(ancestor.id))
            ? ['Unknown', 'parent']
            : ['Local']
        if (section.projectId !== projectId && !section.anyProject) return ['Mismatch']
        // The sidebar can omit ancestors. Only a known root or explicit
        // section resolves inheritance within this project.
        const seen = new Set<string>()
        let t = all.get(id)
        while (t && !seen.has(t.id)) {
          if (t.isArchived || t.providerId === 'droidspace-mirror') return ['Local']
          if (t.projectId !== projectId)
            return t.id === id ? ['Unknown', 'parent'] : ['Local']
          if (t.sectionId)
            return t.sectionId === section.sectionId ? access(t.id !== id) : ['Local']
          // bb takes the threads out of a section that is deleted.
          if (t.parentThreadId === null)
            return section.paused === 'section-deleted' && known
              ? ['Local', 'section-deleted']
              : ['Local']
          seen.add(t.id)
          t = all.get(t.parentThreadId)
        }
        return ['Unknown', 'parent']
      }
      const [mode, cause] = sharing()
      const active = mode === 'Auto' || mode === 'Inherited'
      const off = mode === 'Local' || mode === 'Mismatch'
      const shared = !!copies.found.length
      // Where it goes now, or else where its copy is.
      const here = copies.found.some((copy) => copy.space === copies.at)
      const place = active || here || !shared ? copies.at : copies.found[0].space
      const scope = (account || shared) && place && copies.nameOf(place)
      const reads = readersOf(active || here || !shared ? state : copies.found[0].view)
      // Only these threads began to share without anybody touching them.
      const since =
        active && section && section.projectId !== projectId ? opened?.(section) : undefined
      return {
        since,
        destination: section?.space ?? account?.space,
        configured: !!placement,
        shared,
        // Whether the copy is in the Space that a label names anyway.
        here,
        copies,
        view: state,
        off,
        mirror,
        isMirror,
        audience: section || shared || views?.length === 1 ? reads?.join(', ') : undefined,
        mode,
        heard: heard(mode, cause),
        says: says({
          mode,
          cause,
          section: section?.name,
          since,
          others: people(account?.readers.filter((d) => d !== account.did) ?? [], nameOf),
        }),
        active,
        scope: scope || 'Check access',
        count: reads?.length,
        place: section?.space?.split('/').at(-1) || 'Droidspace',
        settingsProject: section?.projectId ?? projectId,
        section: section && !/did:/i.test(section.name) ? section.name : undefined,
      }
    }
  }
  function Outgoing({
    views,
    read,
    sidebar,
  }: {
    views: NonNullable<Reader['views']>
    read: Reader
    sidebar: Sidebar
  }) {
    const navigate = useBbNavigate()
    const [search, filter] = useKept('outgoing search', '')
    const [open, setOpen] = useKept('outgoing open', false)
    function close() {
      setOpen(false)
      filter('')
    }
    const { threads, projects, status } = sidebar
    const lookup = visibility(read, threads)
    const rows = threads
      .flatMap((t) => {
        const item = lookup(t.id, t.projectId)
        if (item.isMirror) return []
        const copies = views.flatMap((v) =>
          v.status === 'connected' &&
          v.account &&
          v.history?.space === v.account.space &&
          v.history.forThread(t)
            ? [v.account.space]
            : [],
        )
        const review =
          !item.active &&
          item.mode !== 'Local' &&
          (item.configured || item.mode === 'Unknown' || item.mode === 'Checking')
        if (!item.active && !review && !copies.length) return []
        const title = t.displayTitle || t.title || 'Untitled thread'
        const project =
          projects.find((p) => p.id === t.projectId)?.name ?? 'Unknown project'
        const space = item.destination?.split('/').at(-1)
        const label = item.active
          ? 'Sharing to ' + item.scope + (item.mode === 'Inherited' ? ' · Inherited' : '')
          : review
            ? item.mode === 'Mismatch'
              ? 'Off · Wrong project'
              : labels[item.mode][0] + (item.configured && space ? ' · ' + space : '')
            : 'Sharing off'
        return [
          {
            id: t.id,
            title,
            project,
            label,
            active: item.active,
            review,
            audience: item.active ? item.audience : undefined,
            copies: copies.map((s) => s.split('/').at(-1)).join(', '),
          },
        ]
      })
      .sort(
        (a, b) =>
          Number(b.active) - Number(a.active) || Number(b.review) - Number(a.review),
      )
    const active = rows.filter((r) => r.active)
    const uncertain = rows.filter((r) => r.review).length
    const matches = rows.filter((r) =>
      [r.title, r.project, r.label, r.audience, r.copies]
        .join(' ')
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
    )
    const complete =
      (!status || status === 'ready') && views.every((v) => v.status === 'connected')
    // Mostly the answers are here in a moment, and then there was nothing to do.
    const reading = (['slow', 'reading', 'quiet'] as const).find((how) =>
      views.some((v) => v.reading === how),
    )
    return (
      <>
        <div className="ds-outgoing">
          <button
            className="ds-action"
            aria-haspopup="dialog"
            onClick={() => setOpen(true)}
          >
            What I’m sharing
          </button>
          {reading !== 'quiet' && (active.length > 0 || uncertain > 0 || !complete) && (
            <small>
              {[
                active.length > 0 &&
                  active.length +
                    (active.length === 1 ? ' thread sharing' : ' threads sharing'),
                ...(reading === 'reading'
                  ? ['Checking…']
                  : [uncertain > 0 && uncertain + ' to check', !complete && 'Incomplete']),
              ]
                .filter(Boolean)
                .join(' · ')}
            </small>
          )}
        </div>
        {open && (
          <Dialog title="What I’m sharing" close={close} reading>
            <small>
              Across all Spaces on this bb server, for threads in the sidebar. Sharing sends
              new eligible prompts and final replies. Published copies can remain after
              sharing stops.
            </small>
            {!complete && (
              <p role="status">
                {reading === 'quiet'
                  ? ''
                  : reading
                    ? 'Still checking some threads or Spaces. Sharing may continue.'
                    : 'Some threads or Spaces couldn’t be checked. Sharing may continue.'}
              </p>
            )}
            {!!rows.length && (
              <input
                type="text"
                data-field="outgoing"
                aria-label="Filter outgoing threads"
                placeholder="Find a thread, project, Space or reader"
                value={search}
                onChange={(e) => filter(e.target.value)}
              />
            )}
            {!matches.length ? (
              <p>
                {rows.length
                  ? 'No matching threads.'
                  : 'No outgoing threads found in the current sidebar.'}
              </p>
            ) : (
              <div className="ds-outgoing-list">
                {matches.map((r) => (
                  <button
                    key={r.id}
                    onClick={() => {
                      close()
                      navigate.toThread(r.id)
                    }}
                  >
                    <strong>{r.title}</strong>
                    <span>
                      {r.label} · {r.project}
                    </span>
                    {r.audience && <small>Readers · {r.audience}</small>}
                    {r.copies && <small>Published in {r.copies}</small>}
                  </button>
                ))}
              </div>
            )}
            <small>
              For sharing labels in bb’s thread list, enable Organize → Rows → Metadata.
            </small>
          </Dialog>
        )}
      </>
    )
  }
  app.slots.navPanel({
    id: panel,
    path: panel,
    title: 'Droidspace',
    icon: 'Layers',
    // The same read as the thread list uses, so this asks for nothing more.
    experimental_useBadge: function useBadge() {
      const { shown, on } = useReader()
      const news = useNews(shown, on)
      const { projects } = experimental_useSidebarThreads()
      return news.length ? { label: newsLabel(news, projects) } : null
    },
    component: keeping(function Hub({ subPath }: { subPath: string }) {
      const read = useReader()
      const { shown: views, wait, on } = read
      const notices = useNotices(views, on)
      const rpc = useRpc<typeof contract>()
      const [viewId, switchTo] = useState('')
      const opened = useRef<{ path: string; id?: string }>(undefined)
      const before = useRef<{ id?: string; failed: boolean }>(undefined)
      const cards = useCards()

      const sidebar = experimental_useSidebarThreads()
      const { projects } = sidebar
      const { projectId } = useBbContext()
      const navigate = useBbNavigate()
      const inspecting = subPath?.startsWith('project-')
      const [choice, select] = useState(projectId ?? '')
      const [page, setTab] = useState<'incoming' | 'history' | 'settings' | undefined>(
        inspecting ? 'settings' : subPath ? 'history' : undefined,
      )
      const [adding, setAdding] = useState(
        () => (!subPath || inspecting) && !!(pendingPair() || pendingTransfer()),
      )
      const [added, setAdded] = useState<ConnectedSpace>()
      const [mode, setMode] = useState<Way>('picker')
      const [incoming, setIncoming] = useState('')
      const draft = useInvitation()
      const { connection: inviting, invite } = draft
      const [welcome, greet] = useState('')
      const [drafts, keep] = useState<Drafts>({
        ...{ words: {}, cites: {}, homes: {}, sent: {}, asks: {} },
      })
      const [reading, readStory] = useState<{ connection: string; path: string }>()
      function add(next: Way = 'picker', link = '') {
        setMode(next)
        setIncoming(link)
        setAdding(true)
      }
      useEffect(() => {
        if (subPath !== 'join') return
        const value = 'https://droidspace.at/' + window.location.hash
        add('join', parseInvitation(value) ? value : '')
        navigate.toPluginPanel(panel, { subPath: '', replace: true })
      }, [subPath])
      // A successful pairing can invalidate the panel before the new view arrives.
      useEffect(() => {
        if (!added) return
        const next = views?.find(
          (v) => v.target?.space === added.space && v.target.did === added.identifier,
        )?.target
        if (!next) return
        switchTo(next.connectionId)
        if (added.created) {
          invite(next.connectionId)
          setTab('settings')
        } else if (added.direct) {
          greet(next.connectionId)
          setTab('incoming')
        }
        setAdded(undefined)
        if (subPath) navigate.toPluginPanel(panel, { subPath: '' })
      }, [views, added, subPath, navigate])
      useEffect(() => {
        if (inspecting) setTab('settings')
        else if (subPath)
          setTab((current) => (current === 'incoming' ? 'incoming' : 'history'))
        else readStory(undefined)
      }, [subPath, inspecting])
      const bound = (id: string) =>
        views?.flatMap((v) => v.groups).find((g) => g.projectId === id)
      const selected = inspecting
        ? projects.find((p) => 'project-' + encodeURIComponent(p.id) === subPath)?.id
        : ((projects.some((p) => p.id === choice) || bound(choice) ? choice : undefined) ??
          projects.find((p) => bound(p.id))?.id ??
          projects[0]?.id)
      const binding = selected && bound(selected)
      const projectView = binding ? views?.find((v) => owns(v, binding)) : undefined
      const requested = views?.find((v) => v.target?.connectionId === viewId)
      // A published-copy link carries a durable Space reference. Resolve
      // only against authorized history, without changing any project binding.
      let path = subPath ?? ''
      try {
        for (let i = 0; i < 2 && !path.startsWith('{'); i++) path = decodeURIComponent(path)
      } catch {
        path = ''
      }
      const linked = path.startsWith('{')
        ? views?.filter((v) => v.history?.lookup.has(path))
        : []
      // If that record can't be read any more, its page doesn't turn to another Space.
      if (linked?.length === 1)
        opened.current = { path, id: linked[0].target?.connectionId }
      const last = opened.current?.path === path ? opened.current.id : undefined
      // The link names its Space. Only its history can say which account has the record, so
      // the first one that is still being read stands there until then.
      const awaited =
        !linked?.length && path.startsWith('{')
          ? views?.find((v) => v.reading && v.target?.space === spaceIn(path))
          : undefined
      const state =
        (inspecting && projectView) ||
        (linked?.length === 1 && linked[0]) ||
        (last && views?.find((v) => v.target?.connectionId === last)) ||
        awaited ||
        requested ||
        projectView ||
        views?.[0]
      useShown(state ? 1 + Number(!!state.account) + Number(!!state.history) : 0)
      useForget(Object.values(pairing), !adding)
      if (!views) {
        // A short wait shows nothing, or the panel would flash after each change.
        const slow = wait === 'slow'
        if (!slow && !notices.news.length && !notices.done.length) return null
        return (
          <div className="ds-hub" {...ignoresDoubleClicks}>
            <style>{styles}</style>
            <div className="ds-page ds-stack">
              <Changes {...notices} projects={projects} />
              {slow && (
                <p role="status">
                  Still reading your Spaces. This has taken more than 30 seconds. They
                  appear here when it’s done.
                </p>
              )}
            </div>
          </div>
        )
      }
      if (!state)
        return (
          <div className="ds-hub" {...ignoresDoubleClicks}>
            <style>{styles}</style>
            <div className="ds-page ds-stack">
              <Changes {...notices} projects={projects} />
              <p role="alert">
                Could not check Space access. Sharing status is unknown. Check your
                connection. We’ll try again automatically.
              </p>
            </div>
          </div>
        )
      const a = state.account
      const names = state.handles ?? {}
      function switchSpace(id: string) {
        greet('')
        readStory(undefined)
        invite('')
        switchTo(id)
        if (subPath) navigate.toPluginPanel(panel, { subPath: '' })
      }
      const destination = projectView?.target
      const setup = state.status === 'setup'
      // Without access, Settings open by themselves and list each project that shares there. That
      // stays while the Space is read again, or the window that stops one would close.
      const id = state.target?.connectionId
      const failed =
        !a && (!state.reading || (before.current?.id === id && before.current!.failed))
      before.current = { id, failed }
      const tab = page ?? (failed ? 'settings' : 'incoming')
      // Whoever does something there has chosen it, and an answer doesn't lead them away. Not
      // before the first Space, because only the way to one stands there then.
      const settle = () => {
        if (!setup) setTab('settings')
      }
      const show = (next: 'incoming' | 'history' | 'settings') => {
        setTab(next)
        if (subPath && !(inspecting && next === 'settings')) {
          if (inspecting && selected) select(selected)
          if (state.target) switchTo(state.target.connectionId)
          navigate.toPluginPanel(panel, { subPath: '' })
        }
      }
      const firstThread =
        welcome === state.target?.connectionId
          ? state.history?.threads
              .filter((t) => t.repo !== a?.did)
              .sort(
                (left, right) =>
                  Date.parse(right.value.createdAt) - Date.parse(left.value.createdAt),
              )[0]
          : undefined
      const excerpt =
        firstThread &&
        state.history?.children
          .get(decodeURIComponent(route(firstThread)))
          ?.find((e) => 'text' in e.value)?.value
      return (
        <div className="ds-hub" {...ignoresDoubleClicks}>
          <style>{styles}</style>
          <div className="ds-page ds-stack">
            <SpaceHeading
              state={state}
              views={views}
              switchTo={switchSpace}
              add={() => add()}
            />
            <Changes {...notices} projects={projects} />
            {adding && (
              <Dialog title="Add a Space" close={() => setAdding(false)}>
                <PairDevice
                  initial={mode}
                  incoming={incoming}
                  project={projects.find((p) => p.id === selected)?.name}
                  onConnected={(entry) => {
                    setAdding(false)
                    setAdded(entry)
                  }}
                  saved={views.find((v) => v.saved)?.saved}
                />
              </Dialog>
            )}
            {inviting === state.target?.connectionId && state.canManage && (
              <Dialog title="Invite a teammate" close={() => invite('')}>
                <Invitation state={state} draft={draft} />
              </Dialog>
            )}
            {welcome === state.target?.connectionId && tab === 'incoming' && a && (
              <section className="ds-light">
                <Sky name={a.space.split('/').at(-1)!} joined />
                <h2>
                  Welcome to <em>{a.space.split('/').at(-1)}.</em>
                </h2>
                {firstThread && 'title' in firstThread.value && (
                  <button
                    className="ds-story"
                    onClick={() => {
                      greet('')
                      readStory({ connection: welcome, path: route(firstThread) })
                      navigate.toPluginPanel(panel, { subPath: route(firstThread) })
                    }}
                  >
                    <small>{names[firstThread.repo] || 'Shared thread'}</small>
                    {firstThread.value.title}
                    {excerpt && 'text' in excerpt && (
                      <span className="ds-preview">{excerpt.text.slice(0, 180)}</span>
                    )}
                    <small>Read thread →</small>
                  </button>
                )}
                <div className="ds-guest">
                  <span>
                    Connected ·{' '}
                    {state.groups.some((g) => owns(state, g) && g.enabled)
                      ? 'Automatic sharing is on for configured sections.'
                      : state.groups.some((g) => owns(state, g))
                        ? 'Check sharing in Settings.'
                        : 'Automatic sharing is off.'}
                  </span>
                  <button onClick={() => greet('')}>Dismiss</button>
                </div>
              </section>
            )}
            <div className="ds-tab-row">
              <nav className="ds-tabs" aria-label="Droidspace">
                {(['incoming', 'history', 'settings'] as const).map((name) => (
                  <button
                    key={name}
                    aria-current={tab === name ? 'page' : undefined}
                    onClick={() => show(name)}
                  >
                    {name === 'incoming'
                      ? 'Incoming'
                      : name === 'history'
                        ? 'History'
                        : 'Settings'}
                  </button>
                ))}
              </nav>
              {views.some((v) => v.account || v.groups.length > 0) && (
                <Outgoing views={views} read={read} sidebar={sidebar} />
              )}
            </div>
            {tab === 'settings' && (
              <div className="ds-own" onClickCapture={settle} onFocusCapture={settle}>
                {setup ? (
                  <section className="ds-light">
                    <Sky
                      name={projects.find((p) => p.id === selected)?.name || 'Firefly'}
                    />
                    <h2>
                      A place for <em>your team.</em>
                    </h2>
                    <p>
                      Bring your conversations and decisions together. Sharing stays off
                      until it is turned on for a project.
                    </p>
                    <button className="ds-primary" onClick={() => add('create')}>
                      Create a Space →
                    </button>
                    <button onClick={() => add('join')}>Join by invitation</button>
                    <button className="ds-action" onClick={() => add()}>
                      Choose an existing Space
                    </button>
                  </section>
                ) : (
                  <>
                    <div className="ds-intro">
                      <h2>Settings</h2>
                      <small>Manage this Space and project sharing.</small>
                    </div>
                    <SpaceAccess key={state.target?.connectionId} state={state} />
                    {(state.reading ? state.manage : state.canManage) && state.target && (
                      <button
                        disabled={!state.canManage}
                        onClick={() => {
                          invite(state.target!.connectionId)
                        }}
                      >
                        Invite a teammate
                      </button>
                    )}
                  </>
                )}
                {/* Without access, still offer to stop what was turned on, in all projects.
                    While the Space is being read, the chosen one is there already, and it
                    stays the same when the answer comes. */}
                {cards(
                  !failed
                    ? [selected]
                    : [
                        ...new Set(
                          [
                            ...state.groups.filter((g) => !state.target || owns(state, g)),
                            ...(state.lookups ?? []).filter(
                              (on) =>
                                !state.target ||
                                on.connectionId === state.target.connectionId,
                            ),
                          ].map((row) => row.projectId),
                        ),
                      ],
                  !failed,
                ).map(([id, key]) => (
                  // Whoever does something for a project has chosen it. Otherwise the panel goes
                  // by what is bound first, and that can change elsewhere.
                  <div
                    key={key}
                    className="ds-own"
                    onClickCapture={() => id && select(id)}
                    onFocusCapture={() => id && select(id)}
                  >
                    <ProjectSharing
                      state={state}
                      projects={projects}
                      selected={id}
                      {...(!failed && {
                        select: (id) =>
                          inspecting
                            ? navigate.toPluginPanel(panel, {
                                subPath: 'project-' + encodeURIComponent(id),
                              })
                            : select(id),
                        switchTo: destination
                          ? () => switchSpace(destination.connectionId)
                          : undefined,
                      })}
                    />
                  </div>
                ))}
              </div>
            )}
            {/* Without its text at first, because a screen reader says only what changes. */}
            {tab !== 'settings' && state.reading && (
              <p role="status">
                {state.reading === 'quiet'
                  ? ''
                  : state.reading === 'reading'
                    ? 'Reading this Space…'
                    : 'Still reading this Space. This has taken more than 30 seconds. It appears here when it’s done.'}
              </p>
            )}
            {tab !== 'settings' && !a && !state.reading && (
              <section className="ds-box ds-stack">
                {state.status === 'setup' ? (
                  <>
                    <p>Connect a Space to browse shared history.</p>
                    <button onClick={() => add()}>Connect a Space</button>
                  </>
                ) : (
                  <p role="status">
                    {state.problem ??
                      (state.silent
                        ? silent.space + ' ' + silent.tries
                        : 'Cannot verify Space access. Check your account and membership.')}
                  </p>
                )}
              </section>
            )}
            {tab !== 'settings' && !!state.snapshot?.omitted && (
              <p role="status">
                Incomplete history · {state.snapshot.omitted} unusable records or
                unavailable writers left out.
              </p>
            )}
            {tab !== 'settings' && state.snapshot?.formerWriters && (
              <p role="status">{former(state.snapshot.formerWriters, names)}</p>
            )}
            {tab !== 'settings' && state.snapshot?.keptWriters && (
              <p role="status">{state.snapshot.keptWriters.about}</p>
            )}
            {tab !== 'settings' &&
              (state.history ? (
                <Reader
                  key={JSON.stringify([
                    state.target?.connectionId ?? state.history.space,
                    tab,
                  ])}
                  drafts={drafts}
                  keep={keep}
                  incoming={tab === 'incoming'}
                  onOpen={() => setTab(tab)}
                  data={state.history}
                  firstRead={
                    reading && reading.connection === state.target?.connectionId
                      ? { path: reading.path, showTools: () => readStory(undefined) }
                      : undefined
                  }
                  mirrorAction={(thread, title) => (
                    <AddMirror
                      key={JSON.stringify([state.target, thread])}
                      view={state}
                      thread={thread}
                      title={title}
                      projects={projects}
                      initial={selected ?? ''}
                    />
                  )}
                  subPath={inspecting ? '' : subPath}
                  names={names}
                  readers={a?.readers}
                  me={a?.did}
                  writer={a?.writer}
                  run={
                    a && state.target
                      ? async (request) => {
                          const result = await rpc
                            .call('conversation', { binding: state.target!, request })
                            .catch(() => null)
                          if (!result) {
                            // If it was shared, the list under Decisions has to show it.
                            if ('approval' in request) read.again()
                            throw Error()
                          }
                          if (typeof result === 'object' && 'refused' in result)
                            throw new Refused(
                              String(result.refused),
                              'reason' in result ? String(result.reason) : undefined,
                              'page' in result ? String(result.page) : undefined,
                            )
                          return result as ConversationResult
                        }
                      : undefined
                  }
                />
              ) : (
                !inspecting && subPath && !state.reading && <p>History unavailable</p>
              ))}
          </div>
        </div>
      )
    }),
  })
  app.slots.experimental_threadContextSegment?.({
    id: 'sharing',
    title: 'Droidspace sharing',
    group: '1_thread',
    summary: function SharingSummary({
      threadId,
      projectId,
      isExpanded,
      onToggle,
      toggleRef,
    }) {
      const item = useData()(threadId, projectId)
      const [short] = labels[item.mode]
      const place = item.active ? ' · ' + item.scope : ''
      const readOnly = 'Read only · ' + (item.mirror?.space ?? 'Check access')
      const text = item.isMirror ? readOnly : short + place
      const label = item.isMirror ? readOnly : item.heard + place
      return (
        <button
          type="button"
          ref={toggleRef}
          aria-expanded={isExpanded}
          onClick={onToggle}
          aria-label={label}
          title={item.active ? label + ' · ' + item.audience : label}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            maxWidth: '100%',
            fontWeight: 600,
            borderRadius: 6,
            padding: '2px 6px',
            cursor: 'pointer',
            background: item.active ? 'var(--primary)' : 'transparent',
            color: item.active ? 'var(--primary-foreground)' : 'inherit',
          }}
        >
          <Icon
            name={
              item.isMirror
                ? 'Eye'
                : item.active
                  ? 'Sent'
                  : item.mode === 'Unknown'
                    ? 'AlertTriangle'
                    : 'Pause'
            }
          />
          <bdi
            style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          >
            {text}
          </bdi>
        </button>
      )
    },
    details: function SharingDetail({
      threadId,
      projectId,
      isExpanded,
      onToggle,
      collapseRef,
    }) {
      const item = useData()(threadId, projectId)
      if (!isExpanded) return null
      return (
        <div style={{ overflowWrap: 'anywhere', padding: 8 }}>
          {item.isMirror
            ? 'This is a read-only copy. Replies here stay local.'
            : item.says.join(' ')}{' '}
          <button
            ref={collapseRef}
            onClick={onToggle}
            style={{ textDecoration: 'underline' }}
          >
            Close
          </button>
        </div>
      )
    },
  })
  app.slots.experimental_threadRowMetadata({
    id: panel,
    useData,
    component: ({ thread, data }) => {
      const item = data?.(thread.id, thread.projectId)
      if (!item) return null
      const { isMirror, mirror, active, mode, shared, scope, copies, here } = item
      const paused = mode === 'Paused'
      // The label names one Space. "Published" stands beside it only if a copy is there.
      const published = shared && (here || !(active || paused))
      const readers = readerCount(item)
      const destination = isMirror
        ? (mirror?.space ?? 'Check access')
        : paused
          ? item.place
          : scope
      const icon = isMirror
        ? 'Eye'
        : mode === 'Unknown'
          ? 'AlertTriangle'
          : active
            ? 'Sent'
            : shared
              ? 'Archive'
              : 'Pause'
      // bb clips the metadata line. Lead with the distinction that must survive.
      const label = isMirror
        ? 'Read only'
        : labels[mode][0] +
          (mode === 'Mismatch' ? ' · Wrong project' : '') +
          (published && !active ? ' · Published' : '')
      const showSpace = isMirror || active || shared || paused
      const copied =
        shared && `Published in ${copies.found.map((copy) => copy.name).join(', ')}`
      const description = isMirror
        ? `Read only mirror · ${destination}`
        : [
            item.heard + (mode === 'Mismatch' ? ' · Wrong project' : ''),
            active && scope,
            mode === 'Inherited' && 'Inherited',
            !active && copied,
            paused && !shared && destination,
            readers,
            readers && item.audience,
            // Not before the readers, who can be those of another Space.
            active && copied,
          ]
            .filter(Boolean)
            .join(' · ')
      return (
        <span
          role="img"
          aria-label={description}
          title={description}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            minWidth: 0,
            maxWidth: '100%',
            whiteSpace: 'nowrap',
            fontWeight: 550,
          }}
        >
          <span aria-hidden="true" style={{ display: 'inline-flex' }}>
            <Icon name={icon} style={{ width: 13, height: 13 }} />
          </span>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {label}
            {!isMirror &&
              !published &&
              ['Local', 'Unknown', 'Checking'].includes(mode) &&
              ' · Droidspace'}
            {published && active && ' · Published'}
            {showSpace && (
              <>
                {' '}
                · <bdi>{destination}</bdi>
              </>
            )}
          </span>
        </span>
      )
    },
  })

  function readerCount({ count, active, shared }: ReturnType<ReturnType<typeof useData>>) {
    if (!active && !shared) return
    if (count == null) return 'Readers unknown'
    return `${count} reader${count === 1 ? '' : 's'}`
  }

  app.slots.experimental_threadHeaderRow({
    id: panel,
    component: function Header({ threadId, projectId }) {
      const item = useData()(threadId, projectId)
      const navigate = useBbNavigate()
      const [open, setOpen] = useState(false)
      const unshared = useUnshared(threadId, open)
      if (item.isMirror) return <MirrorHeader key={threadId} mirror={item.mirror} />
      const { shared, active, mode, scope, audience, copies, off, here } = item
      const places = copies.found.map((copy) => copy.name).join(', ')
      const [sentence, more] = item.says
      return (
        <details
          key={JSON.stringify([projectId, threadId])}
          className="ds-visibility"
          data-state={active ? 'active' : mode === 'Unknown' ? 'warning' : 'off'}
          onToggle={(e) => setOpen(e.currentTarget.open)}
          // It opens the panel, where a notice can then be under the pointer.
          {...ignoresDoubleClicks}
        >
          <style>{`
            .ds-visibility{min-width:0;width:100%;box-sizing:border-box;font-size:13px;line-height:1.4;color:var(--foreground);white-space:normal;overflow-wrap:anywhere;--ds-ink:var(--muted-foreground)}
            .ds-visibility[data-state=active]{--ds-ink:var(--primary)}
            .ds-visibility[data-state=warning]{--ds-ink:var(--foreground)}
            .ds-visibility summary{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:6px;cursor:pointer;list-style:none;padding:6px 10px;border-inline-start:3px solid var(--ds-ink)}
            .ds-visibility summary::-webkit-details-marker{display:none}
            .ds-visibility[data-state=active] summary{background:color-mix(in srgb,var(--ds-ink) 7%,transparent)}
            .ds-visibility summary:hover,.ds-visibility button:hover{background:var(--muted)}
            .ds-visibility summary::after{content:'';width:6px;height:6px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:rotate(45deg);margin:0 2px 3px}
            .ds-visibility[open] summary::after{transform:rotate(225deg);margin-block:3px 0}
            .ds-visibility .ds-facts{display:flex;align-items:center;flex-wrap:wrap;gap:3px 8px;font-size:12px}
            .ds-visibility .ds-facts>*{min-width:0}
            .ds-visibility strong{font-size:13px;font-weight:650}
            .ds-visibility .ds-status{display:inline-flex;align-items:center;gap:6px}
            .ds-visibility .ds-status>span{display:inline-flex;color:var(--ds-ink);flex:none}
            .ds-visibility .ds-status>bdi{min-width:0}
            .ds-visibility .ds-tag{border:1px solid var(--border);border-radius:5px;padding:0 5px;font-weight:550}
            .ds-visibility .ds-unshared{display:grid;gap:6px}
            .ds-visibility .ds-rest{color:var(--muted-foreground)}
            .ds-visibility :focus-visible{outline:2px solid var(--primary);outline-offset:-2px}
            .ds-visibility section{display:grid;grid-template-columns:minmax(0,1fr);gap:6px;padding:8px 12px;max-height:32vh;overflow:auto;border-top:1px solid var(--border)}
            .ds-visibility button{cursor:pointer;padding:6px 4px;font:inherit;font-weight:550;color:inherit;text-decoration:underline;text-underline-offset:3px;white-space:normal;overflow-wrap:anywhere;min-width:0}
          `}</style>
          <summary title="Droidspace sharing details">
            <span className="ds-facts">
              <strong className="ds-status">
                <span aria-hidden="true">
                  <Icon
                    style={{ width: 15, height: 15 }}
                    name={active ? 'Sent' : mode === 'Unknown' ? 'AlertTriangle' : 'Pause'}
                  />
                </span>
                <bdi>{sentence}</bdi>
              </strong>
              {more && <span className="ds-rest"> {more}</span>}
              {shared && (
                <span className="ds-tag">
                  {' '}
                  Published
                  {!(active && here && copies.found.length === 1) && (
                    <>
                      {' '}
                      in <bdi>{places}</bdi>
                    </>
                  )}
                </span>
              )}
              {unshared && <UnsharedTag rows={unshared.rows} />}
            </span>
          </summary>
          <section aria-label="Thread sharing" tabIndex={0}>
            {(active || shared) && (
              <strong>
                Droidspace ·{' '}
                {active
                  ? 'Sharing'
                  : mode === 'Paused' && here
                    ? 'Published · Sharing paused'
                    : 'Published'}{' '}
                · <bdi>{scope}</bdi>
              </strong>
            )}
            {unshared && <UnsharedList {...unshared} later={off || mode === 'Paused'} />}
            {active && item.section && <div>Shared section · {item.section}</div>}
            {item.since && (
              <div>
                Since {item.since}, threads of other projects in this section share too.{' '}
                <button
                  type="button"
                  onClick={() => navigate.toPluginPanel(panel, { subPath: '' })}
                >
                  Look at this change
                </button>
              </div>
            )}
            {mode === 'Mismatch' && (
              <div>
                To share this thread too, open the section’s settings and choose “Change
                scope”.
              </div>
            )}
            {(shared || (audience && mode !== 'Local')) && (
              <WhoReads copies={copies} view={item.view} active={active} off={off} />
            )}
            <AboutCopies
              copies={copies}
              to={active && copies.at ? copies.nameOf(copies.at) : undefined}
              off={off}
            />
            {!off && (
              <div>
                To stop, move this thread to a section that doesn’t share, or choose “Stop
                sharing…” in Droidspace. A message that is already being sent can still
                arrive.
              </div>
            )}
            <div style={{ display: 'flex', flexWrap: 'wrap' }}>
              {copies.found.map(({ space, name, entry }) => (
                <button
                  key={space}
                  type="button"
                  onClick={() => navigate.toPluginPanel(panel, { subPath: route(entry) })}
                >
                  {copies.found.length > 1 ? (
                    <>
                      Open copy in <bdi>{name}</bdi>
                    </>
                  ) : (
                    'Open published copy'
                  )}
                </button>
              ))}
              <button
                type="button"
                onClick={() =>
                  navigate.toPluginPanel(panel, {
                    subPath: 'project-' + encodeURIComponent(item.settingsProject),
                  })
                }
              >
                {mode === 'Mismatch'
                  ? 'Open section settings'
                  : 'Inspect project in Droidspace'}
              </button>
            </div>
          </section>
        </details>
      )
    },
  })
})
