const names = { github: 'GitHub', linear: 'Linear', notion: 'Notion', slack: 'Slack' }
const labels = {
  github: 'Repository',
  linear: 'Issue',
  notion: 'Page or block',
  slack: 'Message',
}
const modes = {
  github: 'Issues, pull requests and Discussions',
  linear: 'Issue details and comments',
  notion: 'Pages and selected blocks',
  slack: 'Messages and threads',
}
const health = {
  running: 'Syncing…',
  paused: 'Needs attention',
  waiting: 'Waiting for sync',
  partial: 'Some items failed',
  stale: 'Overdue',
  current: 'Last sync succeeded',
}

// What the parts of a record hold, in words for the owner. They come from the
// lens and the records of each app, and never from the app itself, which could
// describe a comment as a date. Another app may use the same names for something
// else, so they apply to one collection. Names that explain themselves have none.
const partWords = {
  'at.droidspace.github.conversation': {
    source: 'the item’s address on GitHub',
    scope: 'which choice the app used',
    revisionBasis: 'where its time comes from, or a note that the app could not refresh it',
    review: 'the result of a review, and the commit it was about',
    reviewBody: 'the text of a review',
    reviewComment: 'comments on lines of code',
    reviewLocation: 'the file, line and commit of such a comment',
    commit: 'commit IDs',
    mergeCommit: 'the ID of the commit that merged it',
    hidden: 'that a comment or review is hidden on GitHub and why, but not its words',
    authorName: 'the login of who wrote each part',
  },
  'at.droidspace.linear.issue': {
    source: 'the issue’s ID in Linear',
    identifier: 'the issue key, such as ABC-1',
    workspace: 'the ID of the workspace',
    scope: 'which choice the app used',
    updated: 'when the issue last changed',
    archived: 'whether the issue is archived or in the trash',
    observed:
      'the app’s own time, if Linear gave no later one or no longer returned the issue',
    authorLabel:
      'the label that an app gave its comment. It can be a person’s name, and nobody checks it',
    authorName: 'the display name of who wrote each comment',
  },
}
// Apps whose operator picks what to share from only after the install.
const pickedLater = { 'at.droidspace.linear.issue': 'Linear project' }
const own = (object, key) => (Object.hasOwn(object, key) ? object[key] : undefined)
const day = (at) => new Date(at).toLocaleDateString(undefined, { dateStyle: 'long' })

export function sourcePanel({
  el,
  button,
  stack,
  line,
  select,
  small,
  field,
  api,
  run: attempt,
  session,
  accountName,
  spaceName,
  openRecord,
}) {
  const space = session.account.space
  const body = el('div', 'stack')
  const toggle = button('Manage sources', () => (open ? clear() : run(load)))
  toggle.setAttribute('aria-expanded', 'false')
  const panel = el(
    'section',
    'card stack ds-sources',
    line(el('h2', '', 'Sources'), toggle),
    small('Sync a repository or link an issue, document or chat to a shared message.'),
    body,
  )
  body.hidden = true
  let open = false,
    epoch = 0,
    timer
  // What someone chose in each menu, until they decide. Every view is built
  // afresh, and going back must not choose something else for them.
  const kept = new Map()
  // Each installed app, as last loaded, to say what a review changes.
  let installs = new Map()
  // The view of the list that is on screen, what it shows, and whether the list was
  // there when the page was hidden.
  let listing = null,
    seen,
    left = false,
    asking = null
  // An action that failed leaves the list on screen, so keep that current again.
  const run = async (fn) => {
    try {
      await attempt(fn)
    } finally {
      if (listing !== null) listing = epoch
    }
  }
  // Details that someone opened stay open when the list is drawn again.
  const unfolded = new Set()
  function fold(key, label, ...children) {
    const details = el('details', '', el('summary', '', label), ...children)
    details.open = unfolded.has(key)
    details.ontoggle = () => unfolded[details.open ? 'add' : 'delete'](key)
    return details
  }
  function menu(key, options, { ids = options.map(([value]) => value), onchange } = {}) {
    const list = select(options)
    const at = ids.indexOf(kept.get(key))
    if (at >= 0) list.value = options[at][0]
    list.onchange = () => {
      kept.set(key, ids[options.findIndex(([value]) => value === list.value)])
      onchange?.()
    }
    return list
  }
  const appKey = ({ publisher, collection }) => 'app ' + publisher + ' ' + collection
  function clear() {
    clearTimeout(timer)
    epoch++
    open = left = false
    listing = null
    toggle.textContent = 'Manage sources'
    toggle.setAttribute('aria-expanded', 'false')
    body.hidden = true
    body.replaceChildren()
  }
  // The records are off the screen while nobody looks. refresh() brings them back.
  function hide() {
    const was = open || left
    clear()
    left = was
  }
  function show(...parts) {
    listing = null
    // Unlike el(), replaceChildren would print an omitted part as "null".
    body.replaceChildren(...parts.filter((part) => part != null))
    const heading = body.querySelector('h3')
    if (heading) {
      heading.tabIndex = -1
      heading.focus({ preventScroll: true })
    }
  }
  const valid = (id) => id === epoch && panel.isConnected && !document.hidden
  // Its own route, because a list runs beside other requests.
  const call = (action, extra = {}) =>
    api(action === 'list' ? 'sources' : 'integrations', { space, action, ...extra })
  const back = () => button('Back to sources', () => run(load))
  const who = (did) => (accountName(did) === 'Handle unavailable' ? did : accountName(did))
  // Owners can run an app themselves.
  const runsIt = (did) => did === session.account.identifier
  // Who runs an app, at the start of a sentence and inside one, and what they do.
  const runner = (did) => {
    const self = runsIt(did)
    const name = who(did)
    return {
      self,
      Name: self ? 'You' : name,
      name: self ? 'you' : name,
      does: (verb) => ' ' + verb + (self ? '' : 's'),
      computer: (self ? 'your' : 'their') + ' own computer',
    }
  }
  function group(label, description, action) {
    return el(
      'div',
      'ds-source-row',
      el('div', '', el('strong', '', label), small(description)),
      action,
    )
  }
  async function load(notice = '', poll = false) {
    if (typeof notice !== 'string') notice = ''
    const id = ++epoch
    clearTimeout(timer)
    const data = await call('list')
    if (valid(id)) draw(id, data, notice, poll)
  }
  // Without a word and only if something changed. It never replaces a review or a
  // form, and gives way to whatever someone does meanwhile.
  async function refresh() {
    if (document.hidden || asking === epoch || !(left || listing === epoch)) return
    const id = (asking = epoch)
    // After a failure the next one tries again. An action by the owner says what is wrong.
    const data = await call('list').catch(() => null)
    if (asking === id) asking = null
    if (!data || !valid(id) || !(left || listing === id)) return
    if (left || JSON.stringify(data) !== seen) draw(id, data, '', true)
  }
  function redraw(parts) {
    const at = document.activeElement
    const same = (each) =>
      each.textContent === at.textContent && each.ariaLabel === at.ariaLabel
    const peers = () => [...body.querySelectorAll(at.tagName)].filter(same)
    const before = at && body.contains(at) ? peers() : []
    body.replaceChildren(...parts)
    if (!before.length) return
    const after = peers()
    if (after.length === before.length)
      after[before.indexOf(at)].focus({ preventScroll: true })
  }
  function draw(id, data, notice, poll) {
    const { sources, apps, canManage } = data
    clearTimeout(timer)
    seen = JSON.stringify(data)
    left = false
    installs = new Map(
      apps?.installations.map((i) => {
        const { digest } = apps.releases.find((r) => isOffer(r, i)) ?? {}
        return [i.collection, { ...i, digest }]
      }),
    )
    toggle.setAttribute('aria-expanded', 'true')
    toggle.textContent = 'Close sources'
    open = true
    body.hidden = false
    const parts = []
    if (notice) {
      const result = el('p', 'note', notice)
      result.setAttribute('role', 'status')
      parts.push(result)
    }
    const hasApps =
      apps &&
      (apps.releases.length || apps.installations.length || apps.invalid || apps.partial)
    if (hasApps) {
      parts.push(...appRows(apps, canManage))
      if (sources.length) parts.push(el('h3', '', 'On this console'))
    }
    if (!sources.length && !hasApps)
      parts.push(
        small(
          'No sources configured. Ask the console operator to make sources available for this Space.',
        ),
      )
    const connected = sources.find((s) => s.sync)?.sync
    if (connected) {
      const {
        repository,
        visibility,
        health: state,
        imported,
        lastRun,
        connection,
      } = connected
      const sync = button('Sync now', () =>
        run(async () => {
          await call('sync', { connection })
          if (valid(id)) await load()
        }),
      )
      const stop = button('Disconnect…', () => {
        clearTimeout(timer)
        show(
          el('h3', '', 'Disconnect ' + repository + '?'),
          small(
            'Future sync stops. A write in progress may finish. Existing copies stay in this Space.',
          ),
          line(
            back(),
            button(
              'Disconnect repository',
              () =>
                run(async () => {
                  await call('disconnect', { connection })
                  if (valid(id)) await load('Repository disconnected.')
                }),
              'danger',
            ),
          ),
        )
      })
      const info = lastRun
        ? new Date(lastRun.at).toLocaleString() +
          ' · ' +
          imported +
          ' imported · ' +
          lastRun.remaining +
          ' queued · ' +
          lastRun.failed +
          ' failed'
        : 'No completed sync yet'
      parts.push(
        el(
          'div',
          'ds-source-sync stack',
          line(el('strong', '', repository), el('span', 'tag', health[state])),
          small(
            visibility.toLowerCase() + ' · Every five minutes · ' + who(connected.writer),
          ),
          small(info),
          state === 'paused'
            ? small(
                'Check the source login, mapping and audience. Retry or disconnect to review a new connection.',
              )
            : null,
          line(
            state === 'running' ? null : sync,
            button('Refresh status', () => run(load)),
            stop,
          ),
        ),
      )
      if (state === 'running')
        timer = setTimeout(() => {
          if (valid(id)) run(() => load('', true))
        }, 2500)
    }
    for (const [kind, name] of Object.entries(names)) {
      if (hasApps && !sources.some((s) => s.kind === kind)) continue
      if (kind === 'github' && connected) continue
      const source = sources.find((s) => s.kind === kind)
      parts.push(
        group(
          name,
          modes[kind],
          source
            ? button(kind === 'github' ? 'Connect' : 'Link', () => run(() => edit(source)))
            : small('Setup needed'),
        ),
      )
    }
    if (!hasApps && sources.length && sources.length < 4)
      parts.push(small('The console operator controls which sources are available.'))
    if (poll) redraw(parts)
    else show(...parts)
    listing = id
  }
  // All labels, scopes and releases here are untrusted data. Only the two
  // fixed operations below can lead to an owner review.
  function appRows({ releases, installations, invalid, partial, unreadable }, manage) {
    const rows = [
      line(
        el('h3', '', 'Space apps'),
        button('Refresh apps', () => run(load)),
      ),
      small(
        'Project writers offer apps here. Each app runs separately and keeps its own sign-in.',
      ),
    ]
    if (partial)
      rows.push(
        small('Some writers cannot be read now, so apps they offer may be missing.'),
      )
    if (invalid) rows.push(small('Some app or lens records could not be verified.'))
    if (!manage)
      rows.push(
        small(
          'View only. Use the manager CLI or ask your console operator to enable management.',
        ),
      )
    // One card per app: everything one person offers for one kind of record. An
    // offer that is already installed is part of that card, never a second one.
    for (const installed of installations) {
      const { publisher, collection } = installed
      rows.push(
        installedCard(
          installed,
          offersBy(releases, publisher, collection),
          manage,
          unreadable,
        ),
      )
    }
    const others = new Map(releases.map((r) => [r.publisher + ' ' + r.collection, r]))
    for (const { publisher, collection } of others.values()) {
      const selected = installations.find((i) => i.collection === collection)
      if (selected?.publisher === publisher) continue
      const current = selected?.enabled && {
        name:
          releases.find((r) => isOffer(r, selected))?.name ??
          'the app by ' + who(selected.publisher),
      }
      rows.push(offeredCard(offersBy(releases, publisher, collection), current, manage))
    }
    return rows
  }
  const isOffer = (release, { publisher, offer }) =>
    release.publisher === publisher && release.cid === offer.cid
  const offersBy = (releases, publisher, collection) =>
    releases
      .filter((r) => r.publisher === publisher && r.collection === collection)
      .sort((a, b) => b.version - a.version)
  // Every choice that would change something, the present one first.
  function picker(offers, installed) {
    const options = offers.flatMap((release) =>
      release.choices.map((choice) => ({
        release,
        choice,
        now: !!installed && isOffer(release, installed) && installed.choice === choice.id,
      })),
    )
    const available = options
      .filter(({ now }) => !now || installed.status !== 'installed')
      .sort((a, b) => b.now - a.now)
    if (!available.length) return null
    const setting = menu(
      appKey(offers[0]),
      available.map(({ release, choice }, i) => [
        String(i),
        (offers.length > 1 ? 'v' + release.version + ' · ' : '') + choice.label,
      ]),
      {
        ids: available.map(({ release, choice }) => release.key + ' ' + choice.id),
        onchange: explain,
      },
    )
    const chosen = () => available[Number(setting.value)]
    const description = small('')
    const limit = el('p', '')
    function explain() {
      const { choice } = chosen()
      description.textContent = choice.description
      limit.textContent = choice.fields
        ? (choice.title ? 'Titles don’t show. ' : '') + holdsRest
        : noLimit + '.'
    }
    explain()
    return {
      parts: [field('What to share', setting), description, limit],
      review() {
        const { release, choice } = chosen()
        const { publisher, key } = release
        const what = { publisher, key, choice: choice.id }
        return reviewApp('install', what, { changing: installed?.enabled })
      },
    }
  }
  // The only place that says what readers see under a choice.
  function readersSee({ fields, title }, listed) {
    const one = fields.length === 1
    const number = listed && one ? '' : fields.length + ' '
    const which = listed ? (one ? 'this ' : 'these ') : ''
    return (
      'Of each record, readers see ' +
      (title ? 'only ' : 'the title and ') +
      which +
      number +
      (one ? 'part' : 'parts')
    )
  }
  const holdsRest = 'Droidspace holds back everything else.'
  function inWords(name, collection) {
    const words = own(own(partWords, collection) ?? {}, name)
    return words ? words + ' (' + name + ')' : null
  }
  // A choice can name a part whose text readers see as the title. Never give the
  // name of that part as if it were the text.
  const insteadOfTitle = ({ title }, collection) =>
    'In place of every title, readers see ' +
    (inWords(title, collection) ?? 'the text of its part “' + title + '”') +
    '.'
  // The mapping gives readers these beside the parts, whatever a choice lists. Only a
  // review comes with the mapping.
  function beside(map, limit) {
    if (!map)
      return 'Beside each record, readers also see the update time, author IDs and the times of its parts, if the app gives them.'
    const [{ actor, revision, passages }] = map.lenses
    const shown = passages.filter(({ field }) => !limit || limit.fields.includes(field))
    const also = [
      revision && 'the update time',
      (actor || shown.some((p) => p.authorId)) && 'author IDs',
      shown.some((p) => p.createdAt || p.updatedAt) && 'the times of its parts',
    ].filter(Boolean)
    if (!also.length) return null
    return (
      'Beside each record, readers also see ' +
      also.join(', ').replace(/, ([^,]*)$/, ' and $1') +
      ' that the app gives.'
    )
  }
  function parts({ fields }, collection) {
    return [
      el(
        'ul',
        '',
        ...fields.map((name) => el('li', '', inWords(name, collection) ?? name)),
      ),
      fields.some((name) => inWords(name, collection))
        ? small(
            'The words say what each part should hold. The app decides what it puts there.',
          )
        : null,
    ]
  }
  const noLimit = 'Droidspace can’t hold this limit'
  // What holds an installed app to its choice. It holds after a disconnect too.
  function holds(limit, collection) {
    if (limit === null) return el('p', '', noLimit + '. Only the app keeps to it.')
    if (!limit) return null
    if (!limit.fields.length)
      return el(
        'p',
        '',
        'The offer is gone, so nobody can tell what this choice allowed. Droidspace holds back all of it.',
      )
    return el(
      'div',
      '',
      small(
        readersSee(limit) +
          '. ' +
          (limit.title ? insteadOfTitle(limit, collection) + ' ' : '') +
          holdsRest,
      ),
      fold(
        'parts ' + collection,
        'Which parts',
        ...parts(limit, collection),
        small(beside()),
      ),
    )
  }
  // All of it is what the app said in its last report. A silent app may have stopped
  // or not, and nobody here can tell.
  function automatic({ report, stopped, enabled, status, publisher }) {
    const { self, Name, name } = runner(publisher)
    if (stopped)
      return small(Name + ' stopped it on ' + day(stopped.at) + ', the app says.')
    if (!enabled || status !== 'installed') return null
    const { state, source, heldBack } = report?.standing ?? {}
    if (!state) return small('The app hasn’t said that it shares automatically.')
    if (state === 'overdue')
      return small(
        'No word from ' +
          (self ? 'your' : name + '’s') +
          ' app since ' +
          day(report.at) +
          '. It may have stopped, or it may start again. It can share until you disconnect it.',
      )
    return small(
      'The app says that it shares automatically from ' +
        (source
          ? '“' + source + '”.'
          : 'one source, which ' +
            (heldBack ? 'this choice' : 'the app') +
            ' doesn’t name.' +
            (self ? '' : ' Ask ' + name + '.')) +
        (state === 'current'
          ? ''
          : ' Its clock and the one here disagree, so nobody can tell whether that still holds.'),
    )
  }
  // The owner approved the app for the people who had access then.
  function accessChanged({ status, publisher }, manage) {
    if (status !== 'audience changed') return null
    const owner = manage ? 'you' : 'the owner'
    return small(
      'Access to this Space changed after ' +
        owner +
        ' approved this app. It can share nothing new until ' +
        (manage ? 'you review' : 'the owner reviews') +
        ' it again. What it shared before stays readable. If it shared by itself, ' +
        (runsIt(publisher) ? 'you then have' : who(publisher) + ' then has') +
        ' to start that again.',
    )
  }
  // What the run could not refresh, as far as the app names it. An app names only
  // items that readers already have, and at most 20.
  function notRefreshed({ failed, failing = [] }) {
    const rest = failed - failing.length
    const unnamed = failing.length
      ? 'and ' + rest + ' more that the app didn’t name or that can’t be read here.'
      : 'The app didn’t say which, or ' +
        (rest === 1 ? 'its record' : 'their records') +
        ' can’t be read here.'
    return el(
      'div',
      'stack',
      failing.length ? el('strong', '', 'Not refreshed') : null,
      ...failing.map(({ id, title }) => {
        const action = button('Open its record', () => openRecord(id))
        action.setAttribute('aria-label', 'Open its record: ' + title)
        return line(el('span', '', title), action)
      }),
      rest > 0 ? small(unnamed) : null,
    )
  }
  // Without a report, say what the Space itself shows about the app.
  function unreported({ publisher, enabled, records }, unreadable = []) {
    const { self, Name, name, does, computer } = runner(publisher)
    if (unreadable.some(({ repo }) => repo === publisher))
      return small(
        (self ? 'Your records' : 'The records of ' + name) + ' cannot be read now.',
      )
    if (records)
      return small(
        'It has shared ' +
          records +
          (records === 1 ? ' record' : ' records') +
          (enabled
            ? ', but sent no report of a run. When it last ran is not known.'
            : ' and sent no report of a run. They stay searchable.'),
      )
    if (!enabled) return null
    return small(
      records === 0
        ? 'It has shared nothing yet. ' + Name + does('start') + ' it on ' + computer + '.'
        : 'No run reported for this installation.',
    )
  }
  function installedCard(installed, offers, manage, unreadable) {
    const { report, enabled, status, publisher, collection } = installed
    const release = offers.find((r) => isOffer(r, installed))
    const name = release?.name ?? offers[0]?.name ?? collection
    const setting = release?.choices.find((c) => c.id === installed.choice)
    const label = setting?.label ?? installed.choice
    const options = picker(offers, installed)
    const again = status !== 'installed'
    function change() {
      clearTimeout(timer)
      epoch++
      const { parts, review } = picker(offers, installed)
      show(
        el('h3', '', (again ? 'Review ' : 'Change ') + name),
        small((enabled ? 'Now: ' : 'Last choice: ') + label),
        ...parts,
        line(back(), button(enabled ? 'Review change' : 'Review app', review, 'primary')),
      )
    }
    return el(
      'div',
      'ds-source-sync stack',
      line(
        el('strong', '', name + (release ? ' · v' + release.version : '')),
        el('span', 'tag', status),
      ),
      release ? small(release.summary) : null,
      el('p', '', (enabled ? 'Shares: ' : 'Shared: ') + label),
      setting ? small(setting.description) : null,
      holds(installed.limit, collection),
      small(
        runsIt(publisher)
          ? 'You ' + (enabled ? 'run it.' : 'ran it.')
          : who(publisher) + (enabled ? ' runs it.' : ' ran it.'),
      ),
      offers[0]?.version > release?.version
        ? small('Version ' + offers[0].version + ' is offered.')
        : null,
      report
        ? small(
            (report.ended ? 'Last run of the ended installation ' : 'Last run ') +
              new Date(report.at).toLocaleString() +
              ' · ' +
              report.processed +
              ' checked and up to date · ' +
              report.failed +
              ' failed · ' +
              report.remaining +
              ' waiting',
          )
        : unreported(installed, unreadable),
      report?.failed ? notRefreshed(report) : null,
      accessChanged(installed, manage),
      automatic(installed),
      installed.note ? small(installed.note) : null,
      installed.recent?.length
        ? fold(
            'history ' + collection,
            'Selection history',
            ...installed.recent.map((event) =>
              el(
                'p',
                '',
                '#' +
                  event.sequence +
                  ' · ' +
                  (event.enabled ? 'Selected ' : 'Disconnected ') +
                  (event.name ? event.name + ' v' + event.version : collection) +
                  ' · ' +
                  event.choice +
                  ' · ' +
                  who(event.publisher),
              ),
            ),
            small('Latest five changes. Revisions are available through apps list.'),
          )
        : null,
      manage && (options || enabled)
        ? line(
            options
              ? button(
                  !enabled
                    ? 'Install again…'
                    : again
                      ? 'Review again…'
                      : 'Change what it shares…',
                  change,
                )
              : null,
            enabled
              ? button('Disconnect app…', () => reviewApp('stopApp', { collection }))
              : null,
          )
        : null,
    )
  }
  function offeredCard(offers, current, manage) {
    const [{ name, version, summary, publisher, collection }] = offers
    const { parts, review } = picker(offers)
    return el(
      'div',
      'ds-source-sync stack',
      line(el('strong', '', name + ' · v' + version), el('span', 'tag', 'Offered')),
      small('Run by ' + runner(publisher).name + ' · ' + collection),
      el('p', '', summary),
      current ? small('Installing it replaces ' + current.name + '.') : null,
      ...parts,
      manage ? button(current ? 'Review change' : 'Review app', review) : null,
    )
  }
  // The owner decides about a person and their app. Say this in full, because
  // nothing else on the page does, and never fold it away.
  function approval(value, scope, limit, { sample }, map, changing) {
    const { publisher: did, collection } = value
    const { self, Name, name, does, computer } = runner(did)
    const act = changing ? 'Confirm' : 'Install'
    const besides = beside(map, limit)
    // What core shows for a record without the part that replaces its title.
    const neutral = "The owner's choice holds this title back"
    const example = limit?.title && sample.find(({ title }) => title !== neutral)?.title
    const promise =
      'What the app reads from its source and which items it picks is the app’s own promise. Droidspace can’t check that.'
    return [
      el('strong', '', 'Who runs it'),
      el(
        'p',
        '',
        Name +
          does('run') +
          ' this app on ' +
          computer +
          '. It does not run on this page or in the Space.',
      ),
      name === did ? null : small(did),
      ...from(value, scope, changing),
      el('strong', '', 'What it may share · ' + scope.label),
      limit ? null : el('strong', '', noLimit),
      el('p', '', scope.description),
      ...(limit
        ? [
            el('p', '', readersSee(limit, true) + ':'),
            ...parts(limit, collection),
            besides && el('p', '', besides),
            limit.title
              ? el(
                  'p',
                  '',
                  'Titles don’t show, not even those shared under an earlier choice. ' +
                    insteadOfTitle(limit, collection) +
                    ' A record without it gets a neutral title.',
                )
              : null,
            example
              ? el(
                  'p',
                  '',
                  'For example, readers see only ',
                  el('strong', '', example),
                  ' in place of the title.',
                )
              : null,
            el(
              'p',
              '',
              holdsRest +
                ' It does so whoever wrote the record, and refuses to write a record that goes beyond it.' +
                (limit.title
                  ? ''
                  : ' The title always shows, even one shared under an earlier choice, unless it repeats words that are held back.'),
            ),
            el(
              'p',
              'note',
              'This limits what readers see, not what the app takes. ' +
                promise +
                ' Droidspace also can’t stop an app that deliberately puts other text in an allowed part. The whole record stays in its writer’s own repository, where another program with access can read it. ' +
                act +
                ' only if you trust ' +
                (self ? 'the app' : name) +
                ' with that.',
            ),
          ]
        : [
            besides && el('p', '', besides),
            el(
              'p',
              'note',
              'Only the app keeps to this choice. The Space does not check it. If ' +
                (self ? 'the app' : name + ' or the app') +
                ' sends more, readers can see it. ' +
                promise +
                ' ' +
                act +
                ' only if you trust ' +
                (self ? 'it' : 'them') +
                ' with that.',
            ),
          ]),
    ]
  }
  // Nothing in an offer can name what its operator picks later.
  function from({ publisher, collection }, scope, changing) {
    const what = own(pickedLater, collection)
    if (!what) return []
    const { self, Name, name, does } = runner(publisher)
    const { source } = (changing && installs.get(collection).report?.standing) || {}
    const unnamed = scope.namesSource
      ? 'Nothing here names it before the app’s first run, so this page can’t yet.'
      : 'This choice doesn’t let the app name it, so this page can’t.'
    return [
      el('strong', '', 'Which ' + what),
      el(
        'p',
        '',
        source
          ? Name + ' chose it. The app says that it is “' + source + '”.'
          : Name +
              does('choose') +
              (changing ? ' it. ' : ' it after you install this. ') +
              unnamed +
              (self
                ? ''
                : ' Ask ' +
                  name +
                  ' before you ' +
                  (changing ? 'confirm' : 'install') +
                  '. Droidspace can’t hold ' +
                  name +
                  ' to the answer.'),
      ),
    ]
  }
  // What someone finds who opens a citation from before this change.
  function citations(before, limit, { publisher }, { digest }, map) {
    const all = map.lenses[0].passages.map((p) => p.field)
    const shown = (each) =>
      new Set(
        each ? [...each.fields, ...(titled(each) ? ['title'] : [])] : [...all, 'title'],
      )
    const [old, now] = [shown(before?.limit), shown(limit)]
    const less = [...old].some((part) => !now.has(part))
    const more = [...now].some((part) => !old.has(part))
    const moved = before && before.publisher !== publisher
    return (
      (less
        ? 'Old citations of a part that this choice leaves out no longer show its words. They only say that you hold them back. '
        : '') +
      (more
        ? 'Old citations of a part that this choice adds ' +
          (moved ? 'can' : 'will') +
          ' show its words again. '
        : '') +
      (less || more
        ? 'Other old citations show the same as now. '
        : 'Old citations show the same as now. ') +
      (before?.digest === digest
        ? ''
        : (before?.digest ? 'The mapping changes too, so' : 'If the mapping changes too,') +
          ' only quote in the CLI opens them, and only if you chose their mapping from this publisher. ')
    )
  }
  // A choice whose offer is gone holds back everything, so no title shows.
  const titled = (limit) => !limit?.title && limit?.fields.length !== 0
  // Said before an install and again before the disconnect.
  function afterwards({ self, Name }, limit) {
    return (
      'Records already shared stay readable and searchable. ' +
      (limit ? 'Droidspace still holds back what this choice doesn’t allow. ' : '') +
      'The app stops at its next run, because Droidspace takes no more records from it. ' +
      Name +
      ' can still publish records here in other ways' +
      (self ? '.' : ', until you change their access under Members.')
    )
  }
  // State the effect of the install itself, apart from what the app does later.
  function effect(
    { total, truncated, alreadyReadable, opens, sample, unchecked = [] },
    { starts, limit, before, replaces, changing },
  ) {
    const now = changing
      ? ' as soon as you confirm, before the app runs again.'
      : ' as soon as you install, before ' + starts + ' the app.'
    const away = unchecked.length
      ? el(
          'p',
          'note',
          'Not counted, because their records cannot be read now: ' +
            unchecked.map(who).join(', '),
        )
      : null
    const gone =
      replaces && titled(before) && !titled(limit) && (total || unchecked.length)
        ? el(
            'p',
            'note',
            'Titles shared earlier disappear from Droidspace' +
              now +
              ' Copies that people made, such as quotes in messages, may remain.',
          )
        : null
    const amount = (truncated ? 'More than ' : '') + total.toLocaleString()
    const records = amount + ' matching record' + (total === 1 ? '' : 's')
    // Some may be readable already, so count the ones where that changes.
    const changes =
      replaces &&
      !alreadyReadable &&
      opens &&
      records +
        (total === 1 ? ' is' : ' are') +
        ' already in this Space. ' +
        (opens.total
          ? 'In ' +
            (opens.truncated ? 'more than ' : '') +
            opens.total.toLocaleString() +
            ' of them, text that readers can’t see now becomes readable' +
            now +
            (!titled(before) && titled(limit)
              ? ' That can include titles that are hidden now.'
              : '')
          : 'No more of their text becomes readable.')
    if (!total) return [el('p', '', 'This Space has no matching records yet.'), away, gone]
    return [
      el(
        'p',
        '',
        changes ||
          records +
            ' already in this Space ' +
            (alreadyReadable
              ? (total === 1 ? 'is' : 'are') +
                ' searchable now and will stay so' +
                (limit ? ', in the parts that this choice allows.' : '.')
              : (total === 1 ? 'becomes' : 'become') + ' searchable' + now),
      ),
      el(
        'ul',
        '',
        ...sample.map(({ title, kind, writer }) =>
          el('li', '', title + ' · ' + kind + ' · ' + who(writer)),
        ),
      ),
      total > sample.length ? small('A sample. Search shows the rest.') : null,
      away,
      gone,
    ]
  }
  function reviewApp(action, choice, { changing } = {}) {
    clearTimeout(timer)
    const id = ++epoch
    return run(async () => {
      const {
        key,
        release,
        value,
        document: map,
        audience,
        previousLens,
        existing,
        limit,
      } = await call(action, choice)
      if (!valid(id)) return
      const installing = action === 'install'
      const scope = release?.choices.find((c) => c.id === value.choice)
      const before = installs.get(value.collection)
      const person = runner(value.publisher)
      const { name } = person
      const starts = name + person.does('start')
      const readers = audience.filter(([, read]) => read).map(([did]) => who(did))
      show(
        el(
          'h3',
          '',
          installing
            ? 'Review ' + release.name + ' · v' + release.version
            : 'Disconnect app?',
        ),
        small(spaceName(space) + ' · ' + value.collection),
        installing ? el('p', '', release.summary) : small('Run by ' + name),
        ...(installing ? approval(value, scope, limit, existing, map, changing) : []),
        small('Current readers · ' + readers.join(', ')),
        ...(installing
          ? effect(existing, {
              ...{ starts, limit, changing },
              ...{ before: before?.limit, replaces: previousLens },
            })
          : []),
        installing
          ? el(
              'details',
              '',
              el('summary', '', 'Mapping and release details'),
              el(
                'pre',
                '',
                JSON.stringify(
                  {
                    publisher: value.publisher,
                    release: release.cid,
                    app: release.app,
                    mapping: map,
                  },
                  null,
                  2,
                ),
              ),
            )
          : null,
        el(
          'p',
          'note',
          installing
            ? (previousLens
                ? 'This replaces the current selection for this collection. ' +
                  citations(before, limit, value, release, map)
                : '') +
                'Matching records from any project writer become searchable, now and later. The app adds its own once ' +
                starts +
                (changing ? ' it again' : ' it') +
                '. All Space readers can retain copies.'
            : afterwards(person, before?.limit) + ' A write in progress may finish.',
        ),
        ...(installing
          ? [
              el(
                'p',
                '',
                'A writer can withdraw what they shared, but copies that people already made may remain. You can’t withdraw another writer’s record. You can only choose less, or turn this kind of record off with catalog disable in the CLI.',
              ),
              el('strong', '', 'If you disconnect it later'),
              el('p', '', afterwards(person, limit)),
            ]
          : []),
        line(
          back(),
          button(
            changing ? 'Confirm change' : installing ? 'Install app' : 'Disconnect app',
            () =>
              run(async () => {
                await call('confirm', { key })
                kept.delete(appKey(value))
                if (valid(id))
                  await load(
                    installing
                      ? (changing ? 'Change confirmed.' : 'App installed.') +
                          ' It shares nothing new until ' +
                          starts +
                          (changing ? ' it again.' : ' it.')
                      : 'App disconnected. Its records stay searchable, and the writer can still add more.',
                  )
              }),
            installing ? 'primary' : 'danger',
          ),
        ),
      )
    })
  }
  async function edit({ kind, items }) {
    clearTimeout(timer)
    const id = ++epoch
    const gh = kind === 'github'
    const own = (name) => 'source ' + kind + ' ' + name
    const selector = menu(
      own('item'),
      items.map((x) => [x, x]),
    )
    const opts = gh
      ? [
          ['future', 'New and changed conversations'],
          ['all', 'Include existing conversations too'],
        ]
      : [
          ['reference', 'Reference only'],
          ['capture', 'Copy selected text'],
        ]
    if (kind === 'linear' || kind === 'slack')
      opts.push([
        'expanded',
        kind === 'linear' ? 'Copy issue and comments' : 'Copy the whole thread',
      ])
    const mode = menu(own('mode'), opts)
    const fields = [
      el('h3', '', (gh ? 'Connect ' : 'Link ') + names[kind]),
      field(labels[kind], selector),
      field(gh ? 'Sync scope' : 'What to share', mode),
    ]
    let message
    if (gh)
      fields.push(
        small(
          'Sync runs on the console even after you sign out. A new comment can bring the whole earlier conversation into this Space.',
        ),
      )
    else {
      const { items } = await api('history', {})
      if (!valid(id)) return
      const messages = items
        .filter((m) => m.threadId && !m.oid)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      if (!messages.length)
        return show(
          el('h3', '', 'Share a conversation first'),
          small('A source link needs a shared message to point to.'),
          back(),
        )
      message = menu(
        own('message'),
        messages.map((m) => [
          m.id,
          m.text.slice(0, 110) + ' · ' + new Date(m.createdAt).toLocaleString(),
        ]),
      )
      fields.push(
        field('Link to this message', message),
        small('This is a one-time link. Future changes are not copied automatically.'),
      )
    }
    show(
      ...fields,
      line(
        back(),
        button(
          'Review',
          () =>
            run(async () => {
              const review = await call('preview', {
                kind,
                item: selector.value,
                mode: mode.value,
                message: message?.value ?? 'none',
              })
              if (!valid(id)) return
              const details = gh
                ? [
                    el(
                      'strong',
                      '',
                      review.source.repository +
                        ' · ' +
                        review.source.visibility.toLowerCase(),
                    ),
                    small(
                      'GitHub account @' +
                        review.source.viewer +
                        ' · ' +
                        review.counts.issues +
                        ' issues · ' +
                        review.counts.pullRequests +
                        ' pull requests · ' +
                        review.counts.discussions +
                        ' Discussions',
                    ),
                    el('p', '', review.initial),
                  ]
                : [
                    el('strong', '', selector.value),
                    small(
                      mode.selectedOptions[0].text + ' · Linked to this shared message',
                    ),

                    el('blockquote', '', review.localMessage),
                    small('Complete record to share'),
                    el('pre', '', JSON.stringify(review.value, null, 2)),
                  ]
              show(
                el('h3', '', 'Review ' + names[kind]),
                ...details,
                el('p', '', spaceName(space) + ' · Publishing as ' + who(review.writer)),
                small('Current readers · ' + review.readers.map(who).join(', ')),
                el('p', 'note', review.notice),
                line(
                  back(),
                  button(
                    gh ? 'Connect and sync' : 'Share with Space',
                    () =>
                      run(async () => {
                        const receipt = await call('confirm', { key: review.key })
                        for (const name of ['item', 'mode', 'message'])
                          kept.delete(own(name))
                        if (valid(id))
                          await load(
                            gh
                              ? 'Repository connected.'
                              : receipt.created
                                ? 'Source linked. Reload the page of this Space to find it.'
                                : 'Already linked.',
                          )
                      }),
                    'primary',
                  ),
                ),
              )
            }),
          'primary',
        ),
      ),
    )
  }
  return { panel, clear, hide, refresh }
}
