import {catchup} from './catchup.mjs'
import {recall} from './recall.mjs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { brief, priorWork } from './brief.mjs'
import { identity, reconstruct, ref } from './model.mjs'
import { collectionsFor } from './namespace.mjs'
import { pin } from './wire.mjs'

export const help = `Project history and collaboration
  brief                               Read recent conversations, decisions, unanswered questions, citations and Git links
  catchup [ISO_TIMESTAMP]              Review activity, questions and possible overlap
  recall QUESTION...                  Find source quotations and follow the evidence
  prior WORDS...                      Find overlapping threads, evidence and decisions
  search WORDS...                     Search text, writer DIDs and Git objects
  read ID | related ID                Inspect a record or follow its links
  inbox                               Review questions and replies addressed to you
  include ID --approve DIGEST          Claim a message once for local context
  ask THREAD RECIPIENT_DID [CITE...]   Preview a question from stdin
  reply QUESTION [CITE...]            Preview a reply from stdin
  decision THREAD CITE...              Preview a decision from stdin
  alternative THREAD CITE...           Preview a proposed alternative from stdin
  observation THREAD CITE...           Preview an observation from stdin
  link THREAD HTTPS_REPO OID CITE...   Preview a link to a local commit
  commits THREAD                      List Git links for a thread
  threads-for HTTPS_REPO OID          Find threads associated with a commit
Use thread and message IDs. To publish, repeat the preview command with identical input and
--approve DIGEST after human review. Every Space reader can read these writes.`

const notes = ['decision', 'alternative', 'observation']
export const writeActions = ['ask', 'reply', 'link', ...notes]

const digest = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex')
export const recordId = (target) => digest(identity(target))
const same = (a, b) => identity(a) === identity(b)
const links = (value) => [value.thread, value.replyTo, ...(value.citations ?? [])].filter(Boolean)
const check = (condition, reason = 'Invalid arguments. See collaboration help.') => {
  if (!condition) throw Error(reason)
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
  check(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(oid), 'Expected a full lowercase Git object ID.')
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
      git('rev-parse', '--show-object-format') === (oid.length === 40 ? 'sha1' : 'sha256') &&
      git('cat-file', '-t', oid) === 'commit'
    )
      return
  } catch {
    /* No directory names or process output in the error. */
  }
  throw Error('Commit unavailable. Run link in a local checkout containing the exact commit.')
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
    check(typeof cid === 'string' && cid.length, 'Missing record revision.')
    return cid
  }
  function find(id, type) {
    const row = index.get(id)
    check(row && (!type || row.collection === type), 'Record missing or wrong type.')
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
      text: v.text,
      to: v.to ?? [],
      ...(v.replyTo ? { replyToId: resolve(v.replyTo) } : {}),
    }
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
  return { records, find, present, addressed, authorization, locate }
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

export async function runAction(args, project, { input, stateDir, cwd } = {}) {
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
  const state = await project.state()
  check(project.space === space && project.did === did, 'Project changed.')
  const { records, find, present, addressed, authorization, locate } = indexState(state, did, space)
  const untrusted = {
    untrusted: true,
    automaticSharing: false,
    space,
    ...(state.omitted ? { omitted: state.omitted } : {}),
  }
  const results = (rows) => ({ ...untrusted, items: rows.map(present) })
  if (action === 'brief') return { ...untrusted, ...brief(records.map(present)) }
  if(action==='catchup'){
    check(params.length<=1)
    return {...untrusted,...catchup(records.map(present),params[0])}
  }
  if (action === 'recall') {
    const question=params.join(' ').trim()
    check(question.length>0)
    return {...untrusted,...recall(records.map(present),question)}
  }
  if (action === 'prior') {
    const query = params.join(' ').trim()
    check(query.length > 0 && query.length <= 1024)
    return { ...untrusted, ...priorWork(records.map(present), query) }
  }
  if (action === 'search') {
    const query = params.join(' ').trim().toLowerCase()
    check(query.length > 0 && query.length <= 1024)
    const terms = query.split(/\s+/)
    const hits = records.filter(({ repo, value: v }) => {
      const words = [repo, v.kind, v.text, v.title, v.repository, v.oid].join(' ').toLowerCase()
      return terms.every((term) => words.includes(term))
    })
    return { ...results(hits.slice(-50)), total: hits.length }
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
    const row = find(id, action === 'commits' ? thread : undefined)
    const target = locate(row)
    if (action === 'read') return { ...untrusted, item: present(row) }
    if (action === 'commits')
      return results(
        records.filter((other) => other.collection === gitLink && same(other.value.thread, target)),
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
    check(addressed(row) && itemFor(row).approval === approval, 'Review this message again.')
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
  check(params.length >= (linking ? 4 : replying ? 1 : 2))
  const source = find(id, replying ? message : thread)
  if (replying)
    check(
      source.value.kind === 'question' && addressed(source),
      'Expected a question addressed to this account.',
    )
  const target = replying ? source.value.thread : locate(source)
  const cited = params.slice(linking ? 3 : replying || note ? 1 : 2)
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
    check(typeof text === 'string' && text.trim().length, 'Provide nonempty message text on stdin.')
    check(note || replying || second !== did, 'Choose another recipient.')
  }
  const collection = linking ? gitLink : message
  const body = {
    $type: collection,
    thread: target,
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
  if (body.to) check(readers.includes(body.to[0]), 'Choose a recipient who can read this Space.')
  const expected = authorization(action, [body, readers], targets)
  const row = {
    repo: did,
    collection,
    rkey: 'review_' + expected,
    value: { ...body, createdAt: new Date().toISOString() },
  }
  const location = locate(row)
  check(
    !records.some((other) => same(locate(other), location)),
    'This exact contribution is already published.',
  )
  reconstruct({ space, records: [...records, row] })
  const pinned = pin(body, state.revisions)
  if (!approval)
    return {
      ...untrusted,
      preview: true,
      writer: did,
      audience: 'All Space readers',
      readers,
      draft: pinned,
      sources: targets.map((r) => present(find(recordId(r)))),
      approval: expected,
    }
  check(approval === expected, 'Review changed content or revisions before publishing.')
  // Thread references have no wire CID. Check the reviewed revision too.
  const unchanged = (projected) =>
    targets.every((target) => {
      const key = identity(target)
      return projected?.revisions.get(key) === state.revisions.get(key)
    })
  await project.publish(
    [{ ...row, value: { ...pinned, createdAt: row.value.createdAt } }],
    async (latest, projected) =>
      (!note || unchanged(projected)) &&
      project.space === space &&
      project.did === did &&
      canWrite(latest, did) &&
      JSON.stringify(readerIds(latest)) === JSON.stringify(readers),
  )
  return { published: true, id: recordId(location), ref: location }
}
