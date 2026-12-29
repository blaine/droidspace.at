import { SpaceRef, isValidRecordKey } from '@atproto/syntax'
import { cidForLex } from '@atproto/lex-cbor'
import { uniqueJson } from './lenses.mjs'
import { UsageError } from './commands.mjs'
import { named } from './names.mjs'
import { requireAgreement } from './agreement.mjs'
import { isProgram, requireNoReturn } from './coming-back.mjs'
import { given } from './refusal.mjs'
import { refuseKeys } from './secrets.mjs'
import {
  incomparable,
  incomplete,
  omission,
  requireActive,
  requireKey,
  requireWriter,
  taken,
} from './left-out.mjs'
import { catalogCommand } from './catalog-command.mjs'
import { isPosition } from './history.mjs'
import { installationKey, nextInstallation, hash } from './catalog.mjs'
import {
  applications,
  appNames,
  activeApp,
  publisherOnly,
  existingRecords,
  namedFailures,
  allowance,
  limitOf,
  limits,
  unknownFields,
  offerSchema,
  offerKey,
  reportSchema,
  reportKey,
  partlyKnown,
  validReport,
  roster,
} from './apps.mjs'
import { appRelease, appInstallation, appReport, namespace } from './namespace.mjs'

export const appsHelp = `Space apps (experimental)
  apps list                              Discover releases, settings and last reports
  apps offer LENS_DIGEST < offer.json    Advertise a preset menu (provider)
  apps install WRITER_DID KEY PRESET     Install, reconfigure or upgrade (manager)
  apps disconnect COLLECTION             Stop the cooperative worker (manager)
  apps capture INSTALLATION_CID < record.json   Review a contribution (worker:COLLECTION)
    --after RECORD_KEY                   Refuse if your last record of the item was withdrawn
  apps history RECORD_KEY... --since REV        What became of your records (worker: or source:)
  apps report INSTALLATION_CID < counts.json    Share one run summary or a stop (worker:COLLECTION)
History reads only your own repository in this Space, and shows no text. REV is
in the first preview of the capture whose answer was lost.
Use catalog publish for the provider's lens first. Review every write, then
repeat with --approve HASH. Released descriptions are untrusted. Never include secrets.`
function check(ok, reason = appsHelp) {
  if (!ok) throw new UsageError(reason)
}
const changed = 'App, audience or lens changed. Review apps list and start again.'
export async function appState(project, space, ownerOnly = false) {
  let select, members, result
  if (ownerOnly) ({ select, members } = await project.ownerCatalog())
  else {
    const snapshot = await project.snapshotWithCollections([], (current) => {
      select = current
      return []
    })
    check(snapshot.result.snapshot.space === space && select, changed)
    members = snapshot.members
    result = snapshot.result
  }
  const state = applications(space, members, select(appNames), result?.kept?.accounts)
  // Whole writers only. brief lists single records that were left out.
  const unreadable = (result?.excluded ?? []).filter((row) => !row.collection)
  return { ...state, select, members, result, partial: !!result?.unavailable, unreadable }
}
export function workerSession(session, installation) {
  check(
    session.role.startsWith('worker:') && installation,
    'Use a worker:COLLECTION profile and current installation CID.',
  )
  return { ...session, role: 'source:' + session.role.slice(7), installation }
}
function authorize(state, session, installation) {
  const collection = session.role.slice(7)
  const head = activeApp(state, collection, session.identifier, installation)
  // The owner's selection is always readable. The app it names may not be.
  requireWriter(state.result, state.heads.get(collection.toLowerCase())?.publisher)
  const reason = publisherOnly(state, collection, session.identifier, installation)
  check(head, reason ?? changed)
  return { ...state.lenses.heads.get(collection.toLowerCase()), app: head.offer }
}
const counts = ['failed', 'processed', 'remaining']
// Either the counts of a run or the fact that the app has stopped, never both.
function summarize(input) {
  const { at, stopped, failing, standing, ...rest } = input
  const run = stopped === undefined
  check(
    typeof at === 'string' &&
      (run || (stopped === true && failing === undefined && standing === undefined)) &&
      Object.keys(rest).sort().join() === (run ? counts.join() : ''),
    'Supply a UTC timestamp and three counts, or a UTC timestamp and "stopped": true.',
  )
  return run
    ? {
        at,
        ...rest,
        ...(failing !== undefined && { failing }),
        ...(standing !== undefined && { standing }),
      }
    : { at, processed: 0, failed: 0, remaining: 0, stopped }
}
const invalidReport =
  'Invalid report. Use a UTC timestamp with milliseconds and counts up to one million. failing takes 1 to 20 different record keys in sorted order, and no more than failed. standing takes "until", later than the run by 14 days at most, and optionally "source", a name of up to 200 bytes.'
// The owner's choice says whether readers may learn what an app shares from. Readers
// hold the name back otherwise, but it would still be in the writer's repository.
function checkReport(value, state, { collection }) {
  check(validReport(value) && !partlyKnown(value), invalidReport)
  const { publisher, offer, choice } = state.heads.get(collection.toLowerCase())
  const release = state.releases.get(publisher + '/' + offer.key)
  const chosen = release?.cid === offer.cid && release.choices.find((c) => c.id === choice)
  check(
    value.standing?.source === undefined || chosen?.namesSource,
    "The owner's choice doesn't let the app name its source. Leave standing.source out.",
  )
}
// For a running provider. Counts, and keys of records that the app itself shared.
// No error messages, tokens, titles or item bodies.
export async function reportRun(
  account,
  session,
  installation,
  summary,
  at = new Date().toISOString(),
) {
  workerSession(session, installation)
  const { space, identifier } = session
  check(identifier === account.did, changed)
  const project = account.open(space)
  const state = await appState(project, space)
  return shareReport(project, state, session, installation, { ...summary, at })
}
async function shareReport(project, state, session, installation, summary) {
  const { space } = session
  const pin = authorize(state, session, installation)
  const value = { $type: appReport, space, installation, ...summarize(summary) }
  checkReport(value, state, pin)
  const last = isNews(value, state, pin)
  return project.createAdditional(
    reportSchema,
    reportKey(value),
    value,
    (members, result, select) =>
      result.snapshot.space === space &&
      !!authorize(
        {
          ...applications(space, members, select(appNames), result.kept?.accounts),
          result,
        },
        session,
        installation,
      ),
    pin,
    { last },
  )
}
// Whether readers learn from this report that the app stopped, or that it began to fail.
// The owner's room is kept free for that, or an app would look alive that isn't. Every other
// report is refused with the records that it counts. So is the next failure and the next stop,
// because an app that repeats them would use up the rest.
function isNews(value, state, { collection }) {
  const { report, stopped } = state.heads.get(collection.toLowerCase())
  return value.stopped ? !stopped : value.failed > 0 && !report?.failed
}

export async function appCommand(
  account,
  session,
  args,
  input,
  guard = () => {},
  resolve = undefined,
) {
  const { identifier: did, space, role } = session
  const ref = SpaceRef.parse(space)
  check(
    did === account.did && ref.spaceType === namespace,
    'Check account and project type.',
  )
  const [op, ...rest] = args
  if (op === 'capture') {
    const installation = rest.shift()
    return catalogCommand(
      account,
      workerSession(session, installation),
      ['capture', ...rest],
      input,
      resolve,
    )
  }
  // Works for an app that is disconnected too. It learns only about its own records.
  if (op === 'history') {
    const [flag, rev] = rest.splice(-2)
    check(flag === '--since' && rest.length > 0 && rest.length <= 50)
    check(isPosition(rev), 'Expected the "rev" of an earlier preview after --since.')
    check(
      rest.every(isValidRecordKey) && new Set(rest).size === rest.length,
      'Expected different record keys.',
    )
    const [, name] = /^(?:worker|source):(.+)$/.exec(role) ?? []
    check(name, 'Use a worker:COLLECTION or source:COLLECTION profile.')
    const keys = await account.open(space).history(name, rest, rev)
    return { space, untrusted: true, keys }
  }
  let approval
  if (rest.length >= 2 && rest.at(-2) === '--approve') {
    approval = rest.pop()
    rest.pop()
    check(op !== 'list' && typeof approval === 'string' && /^[0-9a-f]{64}$/.test(approval))
  }
  const arity = { list: 0, offer: 1, install: 3, disconnect: 1, report: 1 }
  check(Object.hasOwn(arity, op) && rest.length === arity[op])
  const project = account.open(space)
  const disconnect = op === 'disconnect'
  if (op === 'report') workerSession(session, rest[0])
  else if (op === 'offer') check(role === 'provider', 'Sign in as a provider.')
  else if (op !== 'list')
    check(
      role === 'manager' && ref.spaceDid === did,
      'Only the owner with a manager profile can select apps.',
    )
  const state = await appState(project, space, disconnect)
  const { members, lenses, heads, blocked, releases } = state
  // A report brings back as much as a record. A program starts with the list, and its own
  // offer can be hidden there, so it learns the reason from that.
  if (op !== 'list' || isProgram(role)) requireNoReturn(state.result)
  const base = { space, untrusted: true }
  if (op === 'list') {
    const { partial, unreadable, view } = state
    const installations = namedFailures(state, (name) => state.select([name]))
    return {
      ...base,
      ...incomplete(state.result),
      partial,
      unreadable,
      ...view,
      installations,
    }
  }
  if (op === 'install') {
    requireActive(state.result, rest[0], 'app')
    requireWriter(state.result, rest[0])
  } else requireKey(state.result, { repo: did })
  check(
    members.some((m) => m.did === did && m.write),
    changed,
  )
  const audience = roster(members)
  // The same record under its key, after a lost answer or a second request.
  async function existing(schema, { key, value }) {
    const found = state
      .select([schema.$type])
      .find((r) => r.ref.repo === did && r.ref.rkey === key)
    if (!found) return
    if (found.ref.cid !== (await cidForLex(value)).toString()) throw taken(found.ref)
    return { created: false, ref: found.ref }
  }
  let commit, review
  if (op === 'report') {
    const installation = rest[0]
    const pin = authorize(state, session, installation)
    const body = await input()
    const summary = given(() => uniqueJson(body))
    const value = { $type: appReport, space, installation, ...summarize(summary ?? {}) }
    checkReport(value, state, pin)
    const key = reportKey(value)
    review = { value, key, collection: pin.collection }
    const there = await existing(reportSchema, review)
    if (!there && !isNews(value, state, pin))
      project.requireRoom([{ collection: appReport, rkey: key, value }])
    commit = async () =>
      there ?? {
        created: true,
        ref: await shareReport(project, state, session, installation, summary),
      }
  } else if (op === 'offer') {
    const lens = lenses.releases.get(did + '/' + rest[0])
    if (!lens) requireWriter(state.result, did)
    check(lens, 'Publish your lens first.')
    await requireAgreement(project, state.result, space)
    const body = await input()
    const offer = given(() => uniqueJson(body))
    check(
      offer && Object.keys(offer).sort().join(',') === 'app,choices,name,summary,version',
      'Expected a release description and presets.',
    )
    const value = {
      $type: appRelease,
      space,
      ...offer,
      collection: lens.collection,
      digest: lens.digest,
      releaseCid: lens.releaseCid,
    }
    const key = offerKey(value)
    check(
      key,
      'Invalid offer. Check the app ID, version, labels, preset IDs and their fields.',
    )
    const unknown = unknownFields(value, lens.document)
    check(
      !unknown.length,
      'The mapping has no passages with these names: ' +
        unknown.join(', ') +
        '. A preset can allow only passages of the mapping. The title is no passage.',
    )
    refuseKeys(value)
    review = { key, value }
    commit = async () => {
      const there = await existing(offerSchema, review)
      if (there) return there
      const ref = await project.createAdditional(
        offerSchema,
        key,
        value,
        (current, result) => {
          guard()
          return result.snapshot.space === space && hash(roster(current)) === hash(audience)
        },
        lens,
      )
      return { created: true, ref }
    }
  } else {
    const release = disconnect ? null : releases.get(rest[0] + '/' + rest[1])
    const collection = disconnect ? rest[0] : release?.collection
    check(collection, changed)
    const name = collection.toLowerCase()
    const prefix = hash(name)
    const head = heads.get(name)
    const previous = head?.cid ?? ''
    check(!blocked.has(prefix) && (!head || head.collection === collection), changed)
    let mapping = null,
      document = null,
      effect,
      selection
    const old = lenses.heads.get(name)
    if (disconnect) {
      check(head?.enabled, 'Already disconnected or unknown.')
      const { publisher, offer, choice, lensCid, audience } = head
      selection = { publisher, offer, choice, lensCid, audience }
    } else {
      check(!lenses.blocked.has(prefix) && (!old || old.collection === collection), changed)
      const choice = rest[2]
      check(
        release.choices.some((c) => c.id === choice),
        'Choose an offered preset.',
      )
      check(
        old?.enabled || [...lenses.heads.values()].filter((l) => l.enabled).length < 32,
        'Disable another lens first.',
      )
      check(
        head?.status !== 'installed' ||
          head.offer.cid !== release.cid ||
          head.choice !== choice ||
          head.publisher !== release.publisher,
        'Already installed.',
      )
      const lens = lenses.releases.get(release.publisher + '/' + release.digest)
      const value = nextInstallation(space, lens, old, true)
      mapping = { key: installationKey(collection, value.sequence), value }
      document = lens.document
      const { publisher, key, cid } = release
      const offer = { key, cid }
      const allowed = allowance(releases, { publisher, offer, choice })
      effect = {
        // What the Space will hold back, or null if only the app keeps to the choice.
        limit: limitOf(allowed),
        existing: {
          ...existingRecords(lens.lens, state.select([collection]), {
            current: lenses.active.find((l) => l.collection === collection),
            now: limits(state),
            next: limits(state, { collection, publisher, offer, choice }),
            publisher,
          }),
          // Their matching records become searchable too, but cannot be counted.
          unchecked: (state.result.excluded ?? [])
            .filter((e) => !e.collection)
            .map((e) => e.repo),
        },
        notice:
          'Installing makes every matching record in this Space searchable at once, before any operator runs. That includes records from any project writer, now and later. The approval covers the writers and limit under existing.covered, not the exact total or sample. existing.opens counts the records in which text becomes readable that is not readable now. ' +
          (allowed
            ? 'This choice allows only ' +
              (allowed.title ? 'these parts: ' : 'the title and: ') +
              allowed.fields.join(', ') +
              (allowed.title
                ? '. In place of every title, readers see: ' + allowed.title
                : '') +
              ". Droidspace holds back the rest of every record of this kind, old or new, whoever wrote it. It can't stop an app that puts other text in an allowed part. The whole text stays in its writer's own repository, where another program with access can read it."
            : "Droidspace can't hold this choice to a limit, because it doesn't list the passages that it allows. Only the app keeps to it."),
      }
      selection = {
        publisher,
        offer,
        choice,
        lensCid: (await cidForLex(value)).toString(),
        audience: hash(audience),
      }
    }
    const sequence = (head?.sequence ?? 0) + 1
    const value = {
      $type: appInstallation,
      space,
      collection,
      sequence,
      previous,
      enabled: !disconnect,
      ...selection,
    }
    const key = installationKey(collection, sequence)
    review = { key, value, release, document, previousLens: old?.cid ?? null, ...effect }
    commit = async () => {
      const ref = await project.installSelection(
        mapping,
        { key, value },
        (current, select) => {
          guard()
          const now = applications(space, current, select(appNames))
          const existing = now.lenses.heads.get(name)
          return (
            hash(roster(current)) === hash(audience) &&
            !now.blocked.has(prefix) &&
            (now.heads.get(name)?.cid ?? '') === previous &&
            (disconnect ||
              (!now.lenses.blocked.has(prefix) &&
                existing?.cid === old?.cid &&
                (existing?.enabled ||
                  [...now.lenses.heads.values()].filter((l) => l.enabled).length < 32)))
          )
        },
      )
      return { created: true, ref }
    }
  }
  if (disconnect)
    review.notice =
      'Disconnect asks the app to stop. The writer can still publish records that readers can search. To prevent that, change their access to the Space.'
  const preview = { ...base, op, writer: did, audience, ...review }
  const { covered, opens } = preview.existing ?? {}
  const expected = hash({ ...preview, existing: covered && [covered, opens.covered] })
  if (!approval)
    return {
      ...preview,
      // An app asks for this at every run. It can use members instead.
      ...(await named(
        op === 'report' ? undefined : resolve,
        audience.map(([did]) => did),
      )),
      ...omission(state.result),
      preview: true,
      approval: expected,
    }
  if (approval !== expected) {
    const error = new UsageError(changed)
    // Only an installation covers records of other writers.
    throw op === 'install' ? incomparable(error, state.result) : error
  }
  guard()
  return { ...base, ...(await commit()) }
}
