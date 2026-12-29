import { catchup } from './catchup.mjs'
import { cutCitations, filesFirst, recall, showing } from './recall.mjs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { cidForLex } from '@atproto/lex-cbor'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { brief, nothingToRecall, nothingWithAll, priorWork } from './brief.mjs'
import {
  absent,
  formerWriters,
  incomplete as lacking,
  inconclusive,
  lacks,
  leftOut,
  withKept,
  omission,
  outOfReach,
  taken,
} from './left-out.mjs'
import {
  builtinLens,
  cite,
  citeNative,
  edges,
  identity,
  isCut,
  recordId,
  reconstruct,
  ref,
  whole,
} from './model.mjs'
import { collectionsFor } from './namespace.mjs'
import { pin } from './wire.mjs'
import { reviewAgreement } from './agreement.mjs'
import { given, NoCitation, refusal, unread, UsageError } from './refusal.mjs'
import { refuseSecrets } from './secrets.mjs'
import { isId, notId } from './signpost.mjs'
import { refuseTooLong } from './text-size.mjs'

export const help = `Project history and collaboration
  brief                               Read recent conversations, decisions, unanswered questions, citations and Git links.
                                      Lists records and writers that this Space leaves out, with the reason
  catchup [ISO_TIMESTAMP]              Review activity, questions and possible overlap
  recall QUESTION...                  Find source quotations and follow the evidence
  prior WORDS...                      Find overlapping threads, evidence and decisions
  search --messages WORDS...          Search messages and Git links only, also by kind and writer DID
  read ID                             Read a message, conversation title or Git link
  related ID                          Follow links both ways, also to what apps share, such as
                                      the issue, pull request and reviews behind a decision
  inbox                               Review questions and replies addressed to you
  include ID --approve DIGEST          Claim a message once for local context
  ask THREAD RECIPIENT_DID [CITE...]   Preview a question from stdin
  reply QUESTION [CITE...]            Preview a reply from stdin
  decision THREAD [MESSAGE...]         Preview a decision from stdin. Cite its evidence in the text
                                      as dsc1_..., such as an issue that an app shares, or give
                                      message IDs. With --new TITLE in place of THREAD, it opens
                                      the conversation
  alternative THREAD [MESSAGE...]      The same for a proposed alternative
  observation THREAD CITE...           Preview an observation from stdin
  link THREAD HTTPS_REPO OID CITE...   Preview a link to a local commit
  commits THREAD                      List Git links for a thread, and app records with those commits
  threads-for HTTPS_REPO OID          Find threads associated with a commit, and app records that name it
Use thread and message IDs. To publish, repeat the preview command with identical input and
--approve DIGEST after human review. A repeat gives the ID of the record that is already
there, with "created": false, and writes nothing. Every Space reader can read these writes.`

// speaker is a role in every kind of message. A decision that one account records
// can be someone else's, and a reader who sees "user" would take the account for them.
export const roleOnly = 'Not recorded. speaker is only a role.'
export const unnamedSpeaker =
  roleOnly + ' The account in sharedBy shared this and may not be who said it.'

const notes = ['decision', 'alternative', 'observation']
export const writeActions = ['ask', 'reply', 'link', ...notes]

const stale = 'Review changed content or revisions before publishing.'
const digest = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex')
export { recordId }
const same = (a, b) => identity(a) === identity(b)
const links = (value) =>
  [value.thread, value.replyTo, ...(value.citations ?? [])].filter(Boolean)
const check = (condition, reason = 'Invalid arguments. See collaboration help.') => {
  if (!condition) throw refusal(Error(reason))
}

function commit(repository, oid) {
  const url = URL.canParse(repository) ? new URL(repository) : null
  check(
    url?.protocol === 'https:' &&
      url.href === repository &&
      url.pathname !== '/' &&
      !url.username &&
      !url.password &&
      !/[?#]/.test(repository),
    'Expected a canonical HTTPS repository URL without credentials, query or fragment.',
  )
  check(
    /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(oid),
    'Expected a full lowercase Git object ID.',
  )
}

// Only link creation touches Git. Nothing from remote search results is run or fetched.
function verifyCommit(cwd, oid) {
  const git = (...args) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
      env: {
        PATH: process.env.PATH,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_NO_REPLACE_OBJECTS: '1',
        GIT_NO_LAZY_FETCH: '1',
        GIT_ALLOW_PROTOCOL: '',
      },
    }).trim()
  try {
    if (
      git('rev-parse', '--show-object-format') ===
        (oid.length === 40 ? 'sha1' : 'sha256') &&
      git('cat-file', '-t', oid) === 'commit'
    )
      return
  } catch {
    /* No directory names or process output in the error. */
  }
  throw Error(
    'Commit unavailable. Run link in a local checkout containing the exact commit.',
  )
}

function indexState(state, account, space) {
  const [thread, message, gitLink] = collectionsFor(space)
  const { snapshot, revisions } = state
  check(snapshot.space === space && account, 'Unavailable project.')
  const { records, gaps } = reconstruct(snapshot)
  const incomplete = new Set(gaps.map((gap) => recordId(gap.from)))
  const index = new Map(records.map((row) => [recordId(ref(space, row)), row]))
  const locate = (row) => ref(space, row)
  const revision = (target) => {
    const cid = revisions.get(identity(target))
    const reason = !cid && absent(state, { id: recordId(target), repo: target.repo })
    if (reason) throw reason
    check(typeof cid === 'string' && cid.length, 'Missing record revision.')
    return cid
  }
  function find(id, type, repo) {
    if (!isId(id)) throw notId([id])
    const row = index.get(id)
    const reason = !row && absent(state, { id, repo })
    if (reason) throw reason
    // It may be in a repository that could not be read this time.
    if (!row && lacks(state)) throw outOfReach(new UsageError('Record missing.'), state)
    if (!row) throw outOfReach(new UsageError('Record missing or wrong type.'), state)
    if (type && row.collection !== type)
      throw new UsageError('Record missing or wrong type.')
    return row
  }
  function present(row) {
    const target = locate(row)
    const id = recordId(target)
    const v = row.value
    const base = {
      id,
      ref: target,
      revision: revision(target),
      createdAt: v.createdAt,
      untrusted: true,
    }
    if (row.collection === thread) return { ...base, kind: 'thread', text: v.title }
    const resolve = (target) => (index.has(recordId(target)) ? recordId(target) : null)
    const metadata = {
      ...base,
      threadId: resolve(v.thread),
      citationIds: (v.citations ?? []).map(resolve),
      incomplete: incomplete.has(id),
    }
    if (row.collection === gitLink)
      return { ...metadata, kind: 'gitLink', repository: v.repository, oid: v.oid }
    return {
      ...metadata,
      kind: v.kind,
      speaker: v.speaker,
      ...(v.speaker !== undefined && { author: roleOnly }),
      text: v.text,
      to: v.to ?? [],
      ...(v.replyTo ? { replyToId: resolve(v.replyTo) } : {}),
    }
  }
  // What the record names is there at another revision. These lead to what is there now.
  function changedSources({ value }) {
    return edges(value)
      .filter(({ target }) => isCut(target))
      .map(({ kind, target }) => {
        const id = recordId(whole(target))
        return { kind, changed: true, ...(index.has(id) && { thereNow: id }) }
      })
  }
  function addressed(row) {
    if (
      row.collection !== message ||
      row.repo === account ||
      !row.value.to?.includes(account) ||
      incomplete.has(recordId(locate(row)))
    )
      return false
    if (row.value.kind === 'question') return true
    if (row.value.kind !== 'answer' || !row.value.replyTo) return false
    const parentId = recordId(row.value.replyTo)
    const parent = index.get(parentId)
    return (
      parent?.repo === account &&
      parent.value.kind === 'question' &&
      parent.value.to?.includes(row.repo) &&
      !incomplete.has(parentId)
    )
  }
  const authorization = (action, content, targets) =>
    digest([
      'droidspace-review-v1',
      account,
      space,
      action,
      content,
      targets.map((r) => [identity(r), revision(r)]),
    ])
  return { records, find, present, changedSources, addressed, authorization, locate }
}

const readerIds = (roster) =>
  roster
    .filter((m) => m.read === true)
    .map((m) => m.did)
    .sort()
const canWrite = (roster, did) =>
  roster.some((m) => m.did === did && m.read === true && m.write === true)

function reviewPath(stateDir, approval) {
  check(
    typeof stateDir === 'string' && stateDir.length,
    'A private local state directory is required.',
  )
  return join(stateDir, 'receipts', approval)
}

export async function runAction(args, project, options = {}) {
  let last
  const state = async () => (last = await project.state())
  const answer = await act(args, { ...project, state }, options)
  // A preview is about what is written. It says apart what can't be read.
  return writeActions.includes(args[0]) || !last?.kept ? answer : withKept(answer, last)
}
// handoff.mjs may open a thread with this title, or cite no message, once it has
// resolved the evidence in the text of a handoff or a decision.
async function act(
  args,
  project,
  { input, stateDir, cwd, opening, uncited, mayAgree } = {},
) {
  const [action, ...params] = args
  let approval
  if (params.includes('--approve')) {
    check(
      (writeActions.includes(action) || action === 'include') &&
        params.indexOf('--approve') === params.length - 2 &&
        /^[0-9a-f]{64}$/.test(params.at(-1)),
    )
    approval = params.pop()
    params.pop()
  }
  if (action === 'brief') check(params.length === 0)
  const [id, second, third] = params
  const { space, did } = project
  const [thread, message, gitLink] = collectionsFor(space)
  const writing = writeActions.includes(action)
  const note = notes.includes(action)
  const text = writing && action !== 'link' ? await input() : null
  // At the preview and again at the approval, before anything is read or written.
  if (typeof text === 'string') {
    refuseSecrets({ ...(opening && { 'the title': opening }), 'the text': text })
    refuseTooLong({ 'the text': text })
  }
  // Others rely on what stays, so it holds whole citations only, wherever it was written.
  // Questions, answers and shared conversations may quote a cut one.
  const [cut] = note ? cutCitations(text) : []
  if (cut)
    throw new NoCitation(
      `The text has a citation that is cut short, ${JSON.stringify(cut.slice(0, 80))}. ` +
        'Copy the whole one from the result, with 64 characters after dsc1_.',
    )
  const state = await project.state()
  check(project.space === space && project.did === did, 'Project changed.')
  const { records, find, present, changedSources, addressed, authorization, locate } =
    indexState(state, did, space)
  const untrusted = {
    untrusted: true,
    automaticSharing: false,
    space,
    ...(state.omitted ? { omitted: state.omitted } : {}),
    ...lacking(state),
    // A preview is about what is written, not about what was shared.
    ...(!writing && formerWriters(state)),
  }
  const results = (rows) => ({ ...untrusted, items: rows.map(present) })
  if (action === 'brief')
    return {
      ...untrusted,
      ...brief(records.map(present)),
      ...(state.omitted ? { leftOut: leftOut(state) } : {}),
    }
  if (action === 'catchup') {
    check(params.length <= 1)
    return { ...untrusted, ...catchup(records.map(present), params[0]) }
  }
  if (action === 'recall') {
    const question = params.join(' ').trim()
    check(question.length > 0)
    try {
      const items = records.map(present)
      const { total, notice, matches, terms } = recall(items, question)
      return {
        total,
        untrusted: true,
        notice,
        ...showing(matches.length, total),
        ...(!total && { note: inconclusive(untrusted, nothingToRecall) }),
        ...formerWriters(state),
        matches: matches.map(({ source, ...match }) => {
          const { ref, revision, id, kind } = source
          const item = items.find((i) => i.id === id)
          const text = item.text ?? [item.repository, item.oid].join(' ')
          const passage = { anchor: id, field: kind, text }
          const citation = cite(
            { ...ref, cid: revision },
            builtinLens('droidspace'),
            passage,
          )
          return { source: { citation, ...source }, ...match }
        }),
        terms,
        ...untrusted,
      }
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
      throw new UsageError(error.message)
    }
  }
  if (action === 'prior') {
    const query = params.join(' ').trim()
    check(query.length > 0 && query.length <= 1024)
    const found = priorWork(records.map(present), query)
    if (found.note) found.note = inconclusive(untrusted, found.note)
    return { ...untrusted, ...found }
  }
  if (action === 'search') {
    // dispatch gives every other search to evidence.
    check(params.shift() === '--messages')
    const query = params.join(' ').trim().toLowerCase()
    check(query.length > 0 && query.length <= 1024)
    const terms = query.split(/\s+/)
    const hits = records.filter(({ repo, value: v }) => {
      const words = [repo, v.kind, v.text, v.title, v.repository, v.oid]
        .join(' ')
        .toLowerCase()
      return terms.every((term) => words.includes(term))
    })
    return {
      ...results(hits.slice(-50)),
      total: hits.length,
      ...(!hits.length && { note: inconclusive(untrusted, nothingWithAll) }),
    }
  }
  if (action === 'threads-for') {
    check(params.length === 2)
    commit(id, second)
    const targets = new Set(
      records
        .filter(({ value: v }) => v.repository === id && v.oid === second)
        .map((row) => recordId(row.value.thread)),
    )
    return results(records.filter((row) => targets.has(recordId(locate(row)))))
  }
  if (action === 'read' || action === 'related' || action === 'commits') {
    check(params.length === 1)
    if (!isId(id)) throw notId([id])
    let row
    try {
      row = find(id, action === 'commits' ? thread : undefined)
    } catch (error) {
      // read has only conversations, and another command may open this record.
      throw action === 'related' ? unread(error) : error
    }
    const target = locate(row)
    if (action === 'read') {
      const item = present(row)
      const changed = changedSources(row)
      const unnamed = item.speaker !== undefined && { author: unnamedSpeaker }
      return {
        ...untrusted,
        note: filesFirst,
        item: {
          ...item,
          ...(changed.length && { changedSources: changed }),
          ...unnamed,
          sharedBy: row.repo,
        },
      }
    }
    if (action === 'commits')
      return results(
        records.filter(
          (other) => other.collection === gitLink && same(other.value.thread, target),
        ),
      )
    const direct = new Set(links(row.value).map(recordId))
    return results(
      records.filter(
        (other) =>
          row !== other &&
          (direct.has(recordId(locate(other))) ||
            links(other.value).some((r) => same(r, target)) ||
            (row.collection === gitLink &&
              other.value.repository === row.value.repository &&
              other.value.oid === row.value.oid)),
      ),
    )
  }
  if (action === 'include' || action === 'inbox') {
    check(action === 'include' ? params.length === 1 && approval : !params.length)
    const itemFor = (row) => {
      const item = present(row)
      return {
        ...item,
        approval: authorization('include', item.id, [item.ref, ...links(row.value)]),
      }
    }
    if (action === 'inbox')
      return {
        ...untrusted,
        items: records
          .filter(addressed)
          .map(itemFor)
          .filter((item) => !existsSync(reviewPath(stateDir, item.approval))),
      }
    const row = find(id, message)
    check(
      addressed(row) && itemFor(row).approval === approval,
      'Review this message again.',
    )
    // Inclusion is a private read. A reader may claim a message, but only
    // a writer can publish a reply. Verify again before consuming the claim.
    const latest = await project.members()
    check(
      project.space === space && project.did === did && readerIds(latest).includes(did),
      'Reader access required.',
    )
    const path = reviewPath(stateDir, approval)
    mkdirSync(join(stateDir, 'receipts'), { recursive: true, mode: 0o700 })
    try {
      writeFileSync(path, '', { flag: 'wx', mode: 0o600 })
    } catch (e) {
      if (e.code === 'EEXIST') throw Error('Already included.')
      throw e
    }
    return { ...untrusted, item: present(row) }
  }
  check(writing, 'Unknown collaboration action.')
  const linking = action === 'link'
  const replying = action === 'reply'
  const least = opening ? 0 : replying || uncited ? 1 : 2
  check(params.length >= (linking ? 4 : least))
  const source = opening ? null : find(id, replying ? message : thread)
  // Say which conversation is left out before judging the question.
  if (replying) find(recordId(source.value.thread), thread, source.value.thread.repo)
  if (replying)
    check(
      source.value.kind === 'question' && addressed(source),
      'Expected a question addressed to this account.',
    )
  const target = opening ? null : replying ? source.value.thread : locate(source)
  const cited = params.slice(linking ? 3 : opening ? 0 : replying || note ? 1 : 2)
  check(cited.length <= 64 && new Set(cited).size === cited.length)
  const citations = cited.map((key) => locate(find(key, message)))
  if (linking) {
    commit(second, third)
    check(
      citations.some((r) => same(find(recordId(r)).value.thread, target)),
      'Cite evidence from the linked thread.',
    )
    verifyCommit(cwd, third)
  } else {
    check(
      typeof text === 'string' && text.trim().length,
      'Provide nonempty message text on stdin.',
    )
    check(note || replying || second !== did, 'Choose another recipient.')
  }
  const collection = linking ? gitLink : message
  const body = {
    $type: collection,
    ...(target && { thread: target }),
    ...(citations.length ? { citations } : {}),
    ...(linking
      ? { repository: second, oid: third }
      : {
          kind: note ? action : replying ? 'answer' : 'question',
          speaker: 'user',
          text,
          ...(note ? {} : { to: [replying ? source.repo : second] }),
          ...(replying ? { replyTo: locate(source) } : {}),
        }),
  }
  const targets = links(body)
  // Resolve the roster only on writes. Approval binds the reader set seen
  // by the reviewer, even when the address itself has not changed.
  const roster = await project.members()
  const readers = readerIds(roster)
  check(project.space === space && project.did === did, 'Project changed.')
  check(canWrite(roster, did), 'Writer access required.')
  if (body.to)
    check(readers.includes(body.to[0]), 'Choose a recipient who can read this Space.')
  const expected = authorization(
    action,
    opening ? [body, readers, opening] : [body, readers],
    targets,
  )
  const review = (there) =>
    reviewAgreement(project, state, { space, mayAgree, approval: expected, there })
  const createdAt = new Date().toISOString()
  // Both keys come from the approval, so a repeat cannot open a second thread.
  const opened = opening && {
    repo: did,
    collection: thread,
    rkey: 'handoff_' + expected,
    value: { $type: thread, title: opening, createdAt },
  }
  if (opened) body.thread = locate(opened)
  const row = {
    repo: did,
    collection,
    rkey: 'review_' + expected,
    value: { ...body, createdAt },
  }
  const location = locate(row)
  let rows = opened ? [opened, row] : [row]
  const receipt = (created, value, cid) => ({
    published: true,
    created,
    id: recordId(location),
    citation: citeNative({ ...location, cid }, value),
    ref: location,
    ...(opened && { threadId: recordId(body.thread) }),
  })
  // The keys come from the content, so what has them now was read for this request.
  // The approval binds the revisions behind these references.
  for (const { value, ...at } of [row, opened].filter(Boolean)) {
    const there = [...records, ...(state.excluded ?? [])].find(
      (other) => other.collection && same(locate(other), locate(at)),
    )
    if (!there) continue
    const words = ({ createdAt, ...rest }) => rest
    if (!there.value || !isDeepStrictEqual(words(there.value), words(value)))
      throw taken(locate(at))
    // Its message was withdrawn. The conversation needs no second title.
    if (at.collection === thread) {
      rows = [row]
      continue
    }
    check(!approval || (await review(true)).accepts(approval), stale)
    return {
      ...receipt(false, there.value, state.revisions.get(identity(location))),
      notice: 'This is already published, under this ID. Nothing new was written.',
    }
  }
  const consent = await review(false)
  given(() => reconstruct({ space, records: [...records, ...rows] }))
  const pinned = pin(body, state.revisions)
  // Without a new read. The write checks it again in any case.
  project.requireRoom(rows)
  if (!approval)
    return {
      ...untrusted,
      ...omission(state),
      preview: true,
      writer: did,
      audience: 'All Space readers',
      readers,
      ...(opened && { opens: { title: opening } }),
      draft: pinned,
      sources: targets.map((r) => present(find(recordId(r)))),
      ...consent.preview,
    }
  check(consent.accepts(approval), stale)
  // Thread references have no wire CID. Check the reviewed revision too.
  const unchanged = (projected) =>
    targets.every((target) => {
      const key = identity(target)
      return projected?.revisions.get(key) === state.revisions.get(key)
    })
  const value = { ...pinned, createdAt }
  await project.publish(
    [...rows.slice(0, -1), { ...row, value }],
    async (latest, projected) =>
      unchanged(projected) &&
      project.space === space &&
      project.did === did &&
      canWrite(latest, did) &&
      JSON.stringify(readerIds(latest)) === JSON.stringify(readers),
    { agrees: consent.agrees(approval) },
  )
  return receipt(true, value, (await cidForLex(value)).toString())
}
