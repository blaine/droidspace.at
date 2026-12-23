// Only this short-lived window can communicate with its opener. The main
// dashboard, sign-in and callbacks keep cross-origin opener isolation.
const status = document.querySelector('#status')
const destination = document.querySelector('#destination')
const send = document.querySelector('#send')
const retry = document.querySelector('#retry')
const verification = document.querySelector('#verification')
const match = document.querySelector('#match')
const choose = document.querySelector('#choose')
const fallback = document.querySelector('#fallback')
let active = true
function end(text) {
  active = false
  status.textContent = text
  destination.textContent = ''
  choose.hidden = verification.hidden = true
  match.value = ''
  match.oninput = null
  send.hidden = retry.hidden = true
  send.onclick = retry.onclick = null
  window.removeEventListener('message', receive)
}
let timeout
function legacy() {
  timeout = setTimeout(
    () =>
      end(
        'Return to bb and start again. If your browser blocks this window, use the private setup link.',
      ),
    10000,
  )
}
function receive(event) {
  if (
    !active ||
    !window.opener ||
    event.source !== window.opener ||
    !/^https:\/\/[a-z0-9-]+\.getbb\.app$/.test(event.origin) ||
    event.data?.type !== 'droidspace.connect' ||
    event.ports.length !== 1
  )
    return
  window.removeEventListener('message', receive)
  clearTimeout(timeout)
  window.opener = null
  start(new URL(event.origin).hostname, event.ports[0])
}
function start(host, port, challenge, external = false) {
  const label = host === 'local-bb' ? 'your bb server' : host
  const guided = Boolean(challenge && location.search === '' && guidedRequest)
  if (guided) {
    send.textContent = 'Continue to sign in'
    fallback.hidden = true
    choose.onclick = async () => {
      choose.disabled = send.disabled = true
      try {
        sessionStorage.setItem(
          'ds.choose',
          JSON.stringify({ host, challenge, until: Date.now() + 180000 }),
        )
        if (currentAccount) {
          const response = await fetch('/api/switch', {
            method: 'POST',
            redirect: 'error',
            headers: { 'content-type': 'application/json', 'x-csrf-token': currentCsrf },
            body: '{}',
          })
          if (!response.ok) throw Error()
        }
        location.replace('/')
      } catch {
        try {
          sessionStorage.removeItem('ds.choose')
        } catch {}
        fallback.hidden = false
        end(
          'Could not open the picker. Open your Space in the dashboard and restart from bb.',
        )
      }
    }
  }
  let currentAccount, currentCsrf
  const matches = () => !external || match.value.toLowerCase() === challenge.slice(-6)
  if (external) {
    send.disabled = true
    match.oninput = () => {
      send.disabled = !matches()
    }
  }
  destination.textContent =
    (external
      ? 'Use the code from your own bb panel. Never use a code someone sent you. '
      : challenge
        ? 'Match ' + challenge.slice(-6) + ' in the Droidspace panel in bb. '
        : '') +
    (host === 'local-bb'
      ? 'Only continue if you started this request on a trusted bb server. Its address cannot be verified here'
      : 'Only continue if you started this request on your own bb server at ' + host) +
    '. Everyone on that server may gain access. Sharing stays off.'
  setTimeout(() => {
    end('Setup expired. Start again in bb.')
    port?.close()
  }, 180000)
  async function check() {
    retry.hidden = send.hidden = true
    status.textContent = 'Checking access…'
    try {
      const response = await fetch('/api/state', { cache: 'no-store', redirect: 'error' })
      if (!response.ok) throw Error()
      const { setupLink, account, handles, handoff, csrf, identity, spaces, pairService } =
        await response.json()
      let selection
      if (guided && !account && identity) {
        const saved = JSON.parse(sessionStorage.getItem('ds.selection') || 'null')
        sessionStorage.removeItem('ds.selection')
        if (
          saved?.until > Date.now() &&
          saved.challenge === challenge &&
          saved.host === host &&
          saved.identifier === identity
        ) {
          if (
            saved.guest &&
            saved.service === pairService &&
            ['reader', 'writer'].includes(saved.role)
          ) {
            const preview = await fetch('/api/invitation', {
              method: 'POST',
              redirect: 'error',
              headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
              body: JSON.stringify({ space: saved.space, role: saved.role }),
            })
            if (!preview.ok) throw Error()
            handles[saved.space.split('/')[1]] = (await preview.json()).handle
            selection = saved
          } else
            selection = spaces?.find(
              (row) =>
                row.space === saved.space &&
                row.role === saved.role &&
                row.service === saved.service,
            )
        }
      }
      if (!active) return
      if (guided) {
        currentAccount = account
        currentCsrf = csrf
        choose.hidden = false
        if (!account && !selection) {
          status.textContent = 'Choose a Space or sign in to find your Spaces.'
          choose.textContent = 'Find my Spaces'
          choose.className = 'primary'
          await choose.onclick()
          return
        }
      }
      if (!selection && (!setupLink || !handoff || !account)) {
        status.textContent =
          'Open a Space in the dashboard, then come back here to check it.'
        retry.hidden = false
        return
      }
      const name = handles?.[account?.identifier ?? identity]
      const space = (selection ?? account).space
      const access = selection
        ? selection.role === 'reader'
          ? 'reader'
          : 'writer'
        : handoff.access
      if (!name) throw Error()
      status.textContent =
        'Connect ' +
        space.split('/').at(-1) +
        ' as ' +
        name +
        ' (' +
        access +
        ') to ' +
        label +
        '? Owner · ' +
        (handles?.[space.split('/')[1]] || 'Unavailable')
      verification.hidden = !external
      send.hidden = false
      send.onclick = async () => {
        if (!active || send.disabled || !matches()) return
        choose.disabled = true
        match.disabled = true
        send.disabled = true
        let transferred = false
        try {
          if (challenge) {
            const sent = await fetch(
              selection?.guest ? '/api/join' : selection ? '/api/select' : '/api/transfer',
              {
                method: 'POST',
                redirect: 'error',
                cache: 'no-store',
                headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
                body: JSON.stringify({
                  ...(selection
                    ? {
                        space,
                        identifier: identity,
                        role: selection.role,
                        service: selection.service,
                      }
                    : { code: new URL(setupLink).hash.slice(4) }),
                  challenge,
                  host,
                }),
              },
            )
            if (!sent.ok) throw Error()
            transferred = true
            if (!active) return
            if (guided) {
              choose.hidden = send.hidden = verification.hidden = true
              destination.textContent = ''
              status.textContent = 'Preparing sign-in with ' + label + '…'
              for (let n = 0; active && n < 20; n++) {
                await new Promise((resolve) => setTimeout(resolve, 1000))
                if (!active) return
                const next = await fetch('/api/continue', {
                  method: 'POST',
                  redirect: 'error',
                  cache: 'no-store',
                  signal: AbortSignal.timeout(5000),
                  headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
                  body: JSON.stringify({ challenge }),
                })
                if (!next.ok) break
                const result = await next.json()
                if (!active) return
                if (result.waiting) continue
                if (!result.url) break
                const url = new URL(result.url)
                if (url.protocol !== 'https:' || url.username || url.password) throw Error()
                status.textContent = 'Opening ' + url.hostname + '…'
                location.replace(url.href)
                return
              }
              end('Switch back to bb to continue sign-in. Your Space selection was sent.')
              return
            }
          } else port.postMessage({ type: 'droidspace.setup', link: setupLink })
          end('Confirmed. Switch back to bb to sign in.')
          port?.close()
          window.close()
        } catch {
          if (!active) return
          end(
            transferred
              ? 'Return to bb to continue sign-in.'
              : 'Setup interrupted. Start again in bb or use the private setup link.',
          )
        }
      }
    } catch {
      if (!active) return
      fallback.hidden = false
      status.textContent =
        'Could not verify your Space and account. Check the dashboard or use its private setup link.'
      retry.hidden = false
    }
  }
  retry.onclick = check
  void check()
}
// A native app may launch a separate browser without a web referrer.
// The hostname in the fragment is only a claim. Collection also checks
// the host embedded in the original private proof on the server.
const guidedRequest = location.hash.endsWith('&flow=2')
const request =
  /^#request=(?:(local-bb|[a-z0-9-]{1,63}\.getbb\.app):)?([a-f0-9]{64})(?:&flow=2)?$/.exec(
    location.hash,
  )
if (request) {
  history.replaceState(null, '', location.pathname)
  const [, host, challenge] = request
  const from = document.referrer && new URL(document.referrer)
  if (
    from &&
    /^https:\/\/[a-z0-9-]+\.getbb\.app$/.test(from.origin) &&
    (!host || host === from.hostname)
  ) {
    start(from.hostname, null, challenge)
  } else if (
    host &&
    (host !== 'local-bb' || guidedRequest) &&
    (!from ||
      from.protocol === 'android-app:' ||
      (guidedRequest && from.origin === location.origin))
  ) {
    start(host, null, challenge, true)
  } else {
    end(
      'Cannot verify the requesting bb server. Refresh bb and start again or use a private setup link.',
    )
  }
} else if (window.opener) {
  legacy()
  window.addEventListener('message', receive)
  window.opener.postMessage('droidspace.ready', '*')
} else
  end(
    'Open the updated Droidspace panel in bb and select “Choose a Space”. You can also copy a private setup link from the dashboard.',
  )
window.addEventListener('pagehide', () => end('Setup closed. Start again from bb.'))
