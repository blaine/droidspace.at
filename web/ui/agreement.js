// The page "What stays when you can no longer share". Whoever has no command line agrees here
// that what they shared can stay readable, or takes that back. It has to work for somebody
// without access, so it stands beside the project page. What somebody agrees to and what
// taking it back does come from the server, the same as in the command.
const agreeing = 'agreement'
const takingBack = 'withdraw:agreement'
// What a link to this page calls each of the two. It says only what is chosen first.
const inLinks = { agreement: agreeing, 'take-back': takingBack }
const chosenIn = (hash) => inLinks[new URLSearchParams(hash.slice(1)).keys().next().value]
/** The Space that a link to this page names, or nothing. */
export function agreementOf(hash = location.hash) {
  const params = new URLSearchParams(hash.slice(1))
  const space = params.get('agreement') ?? params.get('take-back')
  return [...params].length === 1 &&
    /^at:space\/did:[a-z0-9]+:[^/?#\s]+\/at\.droidspace\.project\/[a-z0-9._:~-]+$/i.test(
      space,
    )
    ? space
    : null
}
const hidden =
  'What you shared here is hidden. There is nothing to take back except single items.'
const nothingHere =
  'You can’t share here now, or there is no such Space. So there is nothing to agree to, and nothing to take back.'
const otherwise =
  'If you didn’t expect that, check that this is the right account, or ask the owner.'
const stillReadable =
  'What you shared here can still be readable. The owner may have hidden it.'
/**
 * The way to this page, for everybody whom a Space can ask. Its owner agrees to nothing. Whoever
 * comes from a Space often can't share there, so taking it back is chosen first.
 */
export function agreementLink({ space, identifier }, { el }) {
  const hash = '#take-back=' + encodeURIComponent(space)
  if (!agreementOf(hash) || identifier === space.split('/')[1]) return null
  const link = el('a', 'agreement-link', 'What stays when you can no longer share')
  link.href = hash
  return link
}
/**
 * What write access again brings back, for the owner or the person: its first two sentences say
 * what happens, so they stand out. The rest is what somebody can do.
 */
export function comesBackWords(text, el) {
  const [, lead, rest] = /^(.*?\. .*?\.) (.*)$/.exec(text)
  return [el('p', 'agreement-lead', lead), el('p', '', rest)]
}
/** What stands first, by where the account stands. Without it, the page goes on at once. */
export function whereYouStand({ state, sharing, asked, about }) {
  if (state === 'not-asked') return about
  if (state === 'agreed') return sharing ? null : stillReadable
  if (!sharing) return state === 'needed' && !asked ? nothingHere : hidden
  return about ?? null
}
let agreementTimer
export async function showAgreement(space, tools) {
  const { api, run, renew, home, view, el, small, note, code, button, form, field } = tools
  const { line, card, review, accountField, accountName, continueLogin, select } = tools
  const demo = tools.state.mode === 'demo'
  clearTimeout(agreementTimer)
  const paragraphs = (text) => text.split('\n\n').map((part) => el('p', '', part))
  const words = ({ lead, text }) =>
    lead && [
      el('p', 'agreement-lead', lead),
      text && el('blockquote', 'agreement-text', ...paragraphs(text)),
    ]
  const owner = small(space.split('/')[1])
  if (!demo)
    void api('invitation', { space, role: 'writer' }).then(
      ({ handle }) => (owner.textContent = 'Owned by ' + handle),
      () => {},
    )
  // Whoever signs in a second time for the other of the two is the same person.
  let last
  // Whose agreement it is stands beside the Space, because it can be another account than usual.
  let who
  function show(...content) {
    view.replaceChildren(
      card(
        button(tools.state.account ? '← Back to the Space' : '← Home', home),
        el('div', 'eyebrow', 'Your agreement'),
        el('h1', '', 'What stays when you can no longer share'),
        el('div', 'agreement-space', el('strong', '', space.split('/').at(-1)), owner, who),
        ...content.flat().filter(Boolean),
      ),
    )
  }
  // Before the sign-in, which is for one of the two only.
  function choose(role = agreeing, ...first) {
    who = undefined
    const account = demo
      ? select(tools.state.demoUsers.map((user) => [user.did, user.name]))
      : accountField(last)
    const ways = [
      [agreeing, 'Agree'],
      [takingBack, 'Take back my agreement'],
    ].map(([name, label]) => {
      const way = button(label, () => pick(name))
      way.dataset.role = name
      return way
    })
    const about = el('p', '')
    const permission = small('')
    const submit = button('', null, 'primary')
    function pick(name) {
      role = name
      for (const way of ways)
        way.setAttribute('aria-pressed', String(way.dataset.role === role))
      const agree = role === agreeing
      about.textContent = agree
        ? 'What you share here can then stay readable if you are removed or made a reader. You read the whole text before you agree.'
        : 'While you can share here, nothing disappears. Once you can no longer share, everything you shared here is hidden. This also works after you were removed. You read what it changes before you decide.'
      permission.textContent =
        'You sign in once, only for this, and are signed out again afterwards. This sign-in can read the Space and ' +
        (agree ? 'store' : 'delete') +
        ' your agreement. It can’t share, change or delete anything else.'
      submit.textContent = agree ? 'Sign in to agree →' : 'Sign in to take it back →'
    }
    pick(role)
    show(
      ...first,
      el('div', 'switch', ...ways),
      about,
      form(
        async () => {
          const service = account.value.trim()
          const result = await api('login', { service, role, target: space })
          // The demo has no other server to sign in at.
          if (result.url === '/') {
            await renew()
            await stand()
          } else continueLogin(result)
        },
        demo ? field('Demo account', account) : account.area,
        permission,
        submit,
      ),
      demo
        ? null
        : small('Only sign in if you trust this console operator with Space data.'),
    )
  }
  const ended = ({ signedOut }) =>
    signedOut === false
      ? note(
          'This console no longer has your sign-in, but your account’s server didn’t confirm that it is over. If that server lists your sign-ins, end it there.',
        )
      : signedOut && small('You are signed out again.')
  const forBb = () =>
    note(
      'Did you come from bb? Go back to it. If sharing was paused, it goes on by itself within about half a minute, also for messages that still wait in the queue. If you were about to share something or to turn on sharing, go on there.',
    )
  const other = (label, role, cls) => button(label, () => choose(role), cls)
  const singleItems = () =>
    small('To take back single items, run this on the command line:')
  function found(answer) {
    const { state, sharing, approval, notice, comesBack } = answer
    const first = whereYouStand(answer)
    const agreed = state === 'agreed'
    const unknown = first === nothingHere
    const danger = sharing ? '' : 'danger'
    const label = sharing ? 'Take back my agreement' : 'Hide everything I shared'
    // Before the words about the agreement, because it holds for either change.
    const back = comesBack ? comesBackWords(comesBack, el) : []
    const said = [
      ...back,
      ...(notice ?? []).map(({ text, strong }) =>
        el('p', strong ? 'agreement-lead' : '', text),
      ),
    ]
    const act = agreed
      ? approval
        ? button(label + '…', () => review(label, () => confirm(approval), said), danger)
        : other(label + '…', takingBack, danger)
      : approval
        ? button('Agree', () => run(() => confirm(approval)), 'primary')
        : sharing && other('Agree…', agreeing)
    show(
      agreed ? [] : back,
      // One thing stands out first.
      first && el('p', !agreed && back.length ? '' : 'agreement-lead', first),
      unknown && el('p', '', otherwise),
      (sharing || !agreed) && words(answer),
      agreed && sharing && !approval && forBb(),
      ...(!sharing && state !== 'not-asked' && !unknown
        ? [singleItems(), code('droidspace withdraw list')]
        : []),
      ended(answer),
      act && line(act, approval && button('Sign out, change nothing', () => run(leave))),
      unknown &&
        line(
          button('Use another account', () => {
            last = ''
            choose()
          }),
        ),
    )
  }
  async function finished(answer) {
    clearTimeout(agreementTimer)
    // Without anything else open, the session ended too.
    if (answer.signedOut !== undefined && !tools.state.account && !tools.state.identity)
      await renew()
  }
  async function confirm(approval) {
    let answer
    try {
      answer = await api('agreement', { action: 'confirm', space, approval })
    } catch (error) {
      // Whatever it was, the page shows what is true now.
      if (tools.state) await stand().catch(() => {})
      throw error
    }
    await finished(answer)
    const { state, sharing, notice } = answer
    show(
      el(
        'h2',
        '',
        state === 'agreed'
          ? 'Your agreement is saved'
          : sharing
            ? 'You took it back'
            : 'What you shared here is hidden',
      ),
      ...(state === 'agreed' ? [words(answer), forBb()] : paragraphs(notice)),
      ended(answer),
      state === 'agreed'
        ? line(other('Take back my agreement…', takingBack))
        : sharing && line(other('Agree again…', agreeing)),
    )
    view.focus()
  }
  async function leave() {
    // They stay with what they had chosen.
    const { role } = tools.state.agreement ?? {}
    const answer = await api('agreement', { action: 'leave', space })
    await finished(answer)
    choose(role, el('p', '', 'Nothing was changed.'), ended(answer))
    view.focus()
  }
  // Where this account stands. Without a sign-in, or once it is over, the page begins again.
  async function stand() {
    const { agreement: open } = tools.state
    if (open?.space !== space) return choose(chosenIn(location.hash))
    const name = accountName(open.identifier)
    last = name.startsWith('@') ? name : undefined
    who = small('Your account: ' + name)
    show(el('p', '', 'Checking your agreement…'))
    let answer
    try {
      answer = await api('agreement', { action: 'read', space })
    } catch (error) {
      if (!tools.state) throw error
      if (error.over) {
        await renew()
        choose(open.role)
      } else
        show(
          line(
            button('Try again', () => run(stand), 'primary'),
            button('Sign out, change nothing', () => run(leave)),
          ),
        )
      throw error
    }
    await finished(answer)
    if (answer.approval)
      agreementTimer = setTimeout(() => {
        tools.dialog.close()
        run(async () => {
          await renew()
          if (agreementOf() !== space) return
          choose(open.role, note('You were signed out after a while. Nothing was changed.'))
        })
      }, open.expiresInMs)
    found(answer)
  }
  await stand()
}
