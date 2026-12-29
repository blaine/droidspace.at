import { useMemo, useRef, useState, type ReactNode } from 'react'
import { useRpc } from '@get-bb/plugin-sdk/app'
import { landscape } from '../src/landscape.mjs'
import { useAppeared } from './appeared.ts'
import { ComesBack } from './conversation.tsx'
import type { contract, State } from './server.ts'
import type { InvitationResult } from './invite.ts'

export const onboardingStyles = `
.ds-hub .ds-light{display:grid;gap:15px;min-width:0;grid-template-columns:minmax(0,1fr);container-type:inline-size}
.ds-light .ds-sky{position:relative;isolation:isolate;height:clamp(100px,45cqw,260px);background:#382777;border-radius:15px;overflow:hidden}
.ds-light .ds-sky img{object-position:center 88%}
.ds-sky img{display:block;width:100%;height:100%;object-fit:cover}
.ds-light .ds-sky span{position:absolute;left:13px;top:12px;background:#251846b3;color:#fff9ed;padding:4px 10px;border-radius:22px;font-weight:650;font-size:13px;letter-spacing:-.03em}
.ds-light .ds-sky span:before{content:'◉';margin-right:6px}
.ds-hub .ds-light h2{font-size:clamp(27px,7.7cqw,36px);font-weight:680;line-height:1.08;letter-spacing:-.045em;text-wrap:balance}
.ds-light h2 em{font:italic 1.07em/1 Georgia,serif;color:light-dark(#6741b1,#ceb5ff);letter-spacing:-.045em}
.ds-hub .ds-light label{display:grid;gap:6px;font-weight:600;font-size:13px;min-width:0}
.ds-hub .ds-light input:not([type=checkbox]){font-size:16px;font-weight:400;background:var(--background);border-radius:10px;min-width:0}
.ds-light .ds-target{font-size:12px;color:var(--muted-foreground);display:block}
.ds-hub .ds-light .ds-primary{border:0;min-height:44px;border-radius:11px;background:var(--foreground);color:var(--background);font-size:14px;font-weight:600;text-align:center;padding:12px;text-decoration:none}
.ds-hub .ds-light .ds-primary:hover{opacity:.88}
.ds-hub .ds-ways{display:flex;gap:4px;flex-wrap:wrap;justify-content:center;background:var(--muted);padding:4px;border-radius:12px}
.ds-hub .ds-ways button{border:1px solid transparent;flex:1 auto;padding:7px;min-height:36px}
.ds-hub .ds-ways button[aria-pressed=true]{background:var(--background);border-color:var(--border);box-shadow:0 1px 3px #21163916}
.ds-hub .ds-light .ds-action{justify-self:center}
.ds-light .ds-pass{background:color-mix(in srgb,#957ae2 11%,var(--card));border:1px dashed #9782ba;padding:14px;border-radius:14px}
.ds-light .ds-pass input{font-size:13px}
.ds-light .ds-guest{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center}
.ds-light .ds-access{border-radius:12px;background:var(--muted);padding:14px}
.ds-hub .ds-light a{text-underline-offset:3px;color:inherit}
.ds-hub .ds-light label small{font-weight:400}
.ds-hub .ds-light .ds-story{display:grid;gap:5px;border-radius:13px;text-align:left;padding:16px;background:var(--background);font-size:17px}
.ds-hub .ds-light p{line-height:1.48}
.ds-light .ds-sky+.ds-target{margin-top:-5px}
.ds-hub .ds-light [role=alert]{color:var(--destructive-text,var(--foreground))}
.ds-hub dialog:has(.ds-light){width:min(512px,calc(100vw - 22px));border-radius:21px}
.ds-hub dialog:has(.ds-light) .ds-dialog-body{padding:clamp(15px,3vw,25px) clamp(15px,3vw,25px) 4px}
.ds-light .ds-sky .ds-tall{display:none}
@media(max-width:799px){
  .ds-hub dialog .ds-light,.ds-hub dialog .ds-light form{gap:10px}
  .ds-hub dialog .ds-light .ds-sky{height:clamp(100px,19vh,172px)}
}
@media(min-width:800px){
  .ds-hub dialog:has(.ds-light){width:min(850px,calc(100vw - 36px));min-height:min(540px,92dvh)}
  .ds-hub dialog:has(.ds-light) .ds-dialog-body{padding:28px 34px 4px min(43vw,374px)}
  .ds-hub dialog:has(.ds-light)>.ds-more{min-height:28px;padding-left:min(43vw,374px)}
  .ds-hub dialog .ds-light{container-type:normal}
  .ds-hub dialog .ds-light .ds-sky{position:absolute;inset:0 auto 0 0;width:40%;height:100%;border-radius:0;pointer-events:none}
  .ds-hub dialog .ds-light .ds-sky img{display:none}
  .ds-hub dialog .ds-light .ds-sky .ds-tall{display:block;object-position:center}
  .ds-hub dialog .ds-light .ds-sky span{top:22px;left:22px;background:transparent;font-size:16px}
  .ds-hub dialog .ds-light h2{font-size:40px}
}
`
export function Sky({
  name,
  joined = false,
  guest = false,
  mail = false,
}: {
  name: string
  joined?: boolean
  guest?: boolean
  mail?: boolean
}) {
  const image = useMemo(
    () => landscape(name, joined, guest, mail, true),
    [name, joined, guest, mail],
  )
  const portrait = useMemo(
    () => landscape(name, joined, guest, mail),
    [name, joined, guest, mail],
  )
  return (
    <div className="ds-sky">
      <img alt="" src={image} />
      <img alt="" className="ds-tall" src={portrait} />
      <span>Droidspace</span>
    </div>
  )
}
export type Way = 'create' | 'join' | 'picker'
export type Entry = { space: string; role: 'reader' | 'writer' }
// For writers only, before they accept. Readers share nothing.
export const invitedToShare =
  'What you share here can stay readable if you are removed or made a reader. You will be asked to agree before you share anything, and you can take that back at any time.'
export function invitationLink({ space, role }: Entry) {
  return 'https://droidspace.at/#' + new URLSearchParams({ space, role })
}
export function parseInvitation(value: string): Entry | undefined {
  if (!value.startsWith('https://droidspace.at/#') || value.length > 4096) return
  const params = new URLSearchParams(value.slice(value.indexOf('#') + 1))
  const space = params.get('space'),
    role = params.get('role')
  if (
    params.size !== 2 ||
    !space ||
    space.length > 1024 ||
    (role !== 'reader' && role !== 'writer') ||
    !/^at:space\/did:[a-z0-9]+:[A-Za-z0-9._:%-]+\/(at\.droidspace|app\.getbb)\.project\/[a-zA-Z0-9._:~-]+$/.test(
      space,
    )
  )
    return
  return { space, role }
}
export function Mode({ value, change }: { value: Way; change: (v: Way) => void }) {
  return (
    <div className="ds-ways" role="group" aria-label="How to connect">
      {(['create', 'join', 'picker'] as const).map((id) => (
        <button
          key={id}
          type="button"
          aria-pressed={id === value}
          onClick={() => change(id)}
        >
          {id === 'create' ? 'Create' : id === 'join' ? 'Join' : 'Existing Spaces'}
        </button>
      ))}
    </div>
  )
}
export function Place({ children }: { children: ReactNode }) {
  return (
    <span className="ds-target">
      bb &nbsp; / &nbsp; {window.location.host} · {children}
    </span>
  )
}
// A realtime refresh invalidates the panel while the write RPC is completing.
// Keep the form and response in the Hub and ignore late responses after close.
type Draft = {
  connection: string
  handle: string
  role: Entry['role']
  review?: Extract<InvitationResult, { stage: 'review' }>
  granted?: Extract<InvitationResult, { stage: 'granted' }>
  busy?: boolean
  copied?: boolean
  error?: string
}
export function useInvitation() {
  const revision = useRef(0)
  const [draft, setDraft] = useState<Draft>({ connection: '', handle: '', role: 'reader' })
  function invite(connection: string) {
    revision.current++
    setDraft({ connection, handle: '', role: 'reader' })
  }
  const request = revision.current
  function update(change: Partial<Draft>) {
    if (revision.current !== request) return false
    setDraft((d) => ({ ...d, ...change }))
    return true
  }
  return { ...draft, invite, update }
}
export function Invitation({
  state,
  draft,
}: {
  state: State
  draft: ReturnType<typeof useInvitation>
}) {
  const { invite, granted, handle, role, review, busy, error, copied, update } = draft
  const done = () => invite('')
  useAppeared(granted ?? review)
  const rpc = useRpc<typeof contract>()
  const binding = state.target!
  const name = binding.space.split('/').at(-1)!
  const link = granted && invitationLink({ space: binding.space, role: granted.role })
  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url)
      update({ copied: true })
    } catch {
      update({ copied: false })
    }
  }
  async function submit() {
    if (busy) return
    update({ busy: true, error: '' })
    try {
      const result = await rpc.call('invite', {
        binding,
        request: review ? { token: review.token } : { handle: handle.trim(), role },
      })
      if (result.stage === 'granted') {
        if (!update({ granted: result, review: undefined })) return
        if (review) void copy(invitationLink({ space: binding.space, role: result.role }))
        return
      }
      if (result.stage === 'review') {
        update({ review: result })
        return
      }
      update({
        error:
          result.stage === 'existing'
            ? 'This person already has a different role. Review members in the console.'
            : result.stage === 'changed'
              ? 'The account, review or readers changed. Review access again.'
              : result.stage === 'unconfirmed'
                ? 'Couldn’t confirm the grant. Check the reader list before retrying.'
                : 'Check the handle, owner access and connection, then try again.',
      })
    } catch {
      update({
        error: review
          ? 'Check the reader list before retrying. The request was interrupted.'
          : 'Check your connection and try again.',
      })
    } finally {
      update({ busy: false })
    }
    update({ review: undefined })
  }
  return (
    <section className="ds-light">
      <Sky name={name} mail={!!granted} />
      <Place>{name} · Owner</Place>
      {granted && link ? (
        <>
          <h2>
            Over to <em>@{granted.handle}.</em>
          </h2>
          <p>They have {granted.role} access. Send this invitation privately.</p>
          <div className="ds-pass ds-stack">
            <label>
              Invitation link
              <input
                aria-label="Invitation link"
                value={link}
                readOnly
                onFocus={(e) => e.currentTarget.select()}
              />
            </label>
            <button onClick={() => copy(link)}>
              {copied ? 'Copied · Copy again' : 'Copy invitation'}
            </button>
            {copied === false && (
              <small role="status">
                Clipboard unavailable. Select the link above to copy it manually.
              </small>
            )}
          </div>
          <a className="ds-action" href={link} target="_blank" rel="noopener noreferrer">
            Preview invitation ↗
          </a>
          <button className="ds-primary" onClick={done}>
            Done
          </button>
        </>
      ) : review ? (
        <>
          <h2>
            Invite <em>@{review.handle}?</em>
          </h2>
          <div className="ds-access">
            <b>
              {review.role === 'writer'
                ? 'Writer · Read and contribute'
                : 'Reader · View only'}
            </b>
            <br />
            {review.did}
          </div>
          <p>
            They can read everything here at once, also what was shared earlier. Automatic
            sharing from bb pauses whenever somebody is added or removed, until everybody
            who shares has confirmed in their own bb who can read now.
          </p>
          <small>
            Current readers ·{' '}
            {review.readers.map((d) => state.handles?.[d] || d).join(', ')}
          </small>
          {review.comesBack && <ComesBack {...review.comesBack} />}
          {review.apps && <p>{review.apps.about}</p>}
          <button className="ds-primary" disabled={busy} onClick={submit}>
            {busy ? 'Granting access…' : 'Grant access & copy link'}
          </button>
          <button disabled={busy} onClick={() => update({ review: undefined })}>
            Change access
          </button>
        </>
      ) : (
        <>
          <h2>
            Who’s <em>joining you?</em>
          </h2>
          <form
            className="ds-stack"
            onSubmit={(e) => {
              e.preventDefault()
              void submit()
            }}
          >
            <label>
              Teammate’s handle
              <input
                required
                disabled={busy}
                autoCapitalize="none"
                spellCheck={false}
                autoComplete="off"
                maxLength={254}
                data-field="teammate"
                placeholder="@teammate.example.org"
                value={handle}
                onChange={(e) => update({ handle: e.target.value })}
              />
            </label>
            <div className="ds-ways" role="group" aria-label="Access">
              {(['reader', 'writer'] as const).map((r) => (
                <button
                  type="button"
                  disabled={busy}
                  key={r}
                  aria-pressed={role === r}
                  onClick={() => update({ role: r })}
                >
                  {r === 'reader' ? 'Reader' : 'Writer'}
                </button>
              ))}
            </div>
            <small>
              {role === 'reader'
                ? 'Read shared history.'
                : 'Read shared history and contribute.'}
            </small>
            <button className="ds-primary" disabled={busy || !handle.trim()}>
              {busy ? 'Checking account…' : 'Review invitation →'}
            </button>
          </form>
          <button className="ds-action" onClick={done}>
            I’ll invite people later
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
