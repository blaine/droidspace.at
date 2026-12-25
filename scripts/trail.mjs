// Read-only experiment. These are local fixture schemas, never registered
// Lexicons. Only the connector chooses executable code and trusted writers.
import { createHash } from 'node:crypto'
import { l } from '@atproto/lex-schema'
import { identity, ref } from '../src/model.mjs'
import { collections } from '../src/wire.mjs'

export const questions = 'example.trail.question'
export const documents = 'example.trail.document'
const text = l.string({ minLength: 1, maxLength: 2048 })
const pin = l.object({
  space: l.string({ format: 'space-ref' }),
  repo: l.string({ format: 'did' }),
  collection: l.string({ format: 'nsid' }),
  rkey: l.string({ format: 'record-key' }),
  cid: l.string({ format: 'cid' }),
})
const source = l.object({ format: text, id: text, revision: text })
export const schemas = [
  l.record(
    'any',
    questions,
    l.object({
      text,
      status: l.enum(['open', 'accepted']),
      decision: pin,
      passage: l.object({ document: pin, source, lens: text, anchor: text, digest: text }),
    }),
  ),
  l.record(
    'any',
    documents,
    l.object({
      source,
      author: text,
      title: text,
      markdown: l.optional(l.string({ minLength: 1, maxLength: 16384 })),
      blocks: l.optional(
        l.array(l.object({ id: text, text }), { minLength: 1, maxLength: 64 }),
      ),
    }),
  ),
]

export const digest = (text) => createHash('sha256').update(text).digest('hex')

// Two deliberately tiny, loss-reporting views over native capture shapes.
// Line anchors make sense only within one exact Markdown revision.
function project(document) {
  const { source, markdown, blocks } = document
  if (source.format === 'markdown' && markdown && !blocks)
    return {
      lens: 'markdown-lines/1',
      blocks: markdown.split(/\r?\n/).map((text, i) => ({ anchor: 'L' + (i + 1), text })),
      losses: ['Line endings and Markdown structure omitted'],
    }
  if (
    source.format === 'blocks' &&
    blocks &&
    !markdown &&
    new Set(blocks.map((b) => b.id)).size === blocks.length
  )
    return {
      lens: 'blocks/1',
      blocks: blocks.map(({ id, text }) => ({ anchor: id, text })),
      losses: ['Only the selected block is shown'],
    }
}

function quote(doc, passage) {
  const { source, title, author } = doc.value
  const view = project(doc.value)
  if (
    !['format', 'id', 'revision'].every((k) => source[k] === passage.source[k]) ||
    view?.lens !== passage.lens
  )
    return
  const block = view.blocks.find((b) => b.anchor === passage.anchor)
  if (!block?.text || digest(block.text) !== passage.digest) return
  return {
    ref: doc.ref,
    source: { format: source.format, id: source.id, revision: source.revision },
    title,
    reportedAuthor: author,
    lens: view.lens,
    losses: view.losses,
    ...block,
  }
}

// Read permission covers all collections. A mismatch requires fresh review.
// This cannot retract a copy that a Space member has already obtained.
export function checkAudience(members, approved) {
  const readers = members.filter((m) => m.read).map((m) => m.did)
  const allowed = new Set(approved)
  if (
    !readers.length ||
    allowed.size !== readers.length ||
    !readers.every((id) => allowed.has(id))
  )
    throw Error('Review the changed Space audience')
}

// Resolve only against one confirmed scan. The caller selects a question
// revision and trusted account bindings, never a writer claimed in the text.
export async function readTrail(client, config) {
  const { result, additional, invalid, members } =
    await client.snapshotWithCollections(schemas)
  checkAudience(members, config.approvedReaders)
  const { snapshot, revisions } = result
  const { space, question, importer, repository, commit } = config
  if (
    snapshot.space !== space ||
    question.space !== space ||
    question.collection !== questions
  )
    throw Error('Unexpected question scope')
  const gap = (reason) => ({ untrusted: true, status: 'unresolved', reason })
  const foreign = new Map(additional.map((row) => [identity(row.ref), row]))
  const found = foreign.get(identity(question))
  if (!found || found.ref.cid !== question.cid)
    return gap('question unavailable or changed')
  const { decision, passage } = found.value
  const { document } = passage
  if (
    document.collection !== documents ||
    document.space !== space ||
    document.repo !== importer
  )
    return gap('unexpected document source')
  const doc = foreign.get(identity(document))
  if (!doc || doc.ref.cid !== document.cid) return gap('document unavailable or changed')
  const evidence = quote(doc, passage)
  if (!evidence) return gap('passage mismatch')

  // readProject already verified the CIDs of native edges before projecting
  // them to logical refs. Restore pins for the output from that exact scan.
  const [threads, messages, links] = collections
  const native = new Map()
  for (const row of snapshot.records) {
    const location = ref(space, row)
    const key = identity(location)
    native.set(key, { ref: { ...location, cid: revisions.get(key) }, value: row.value })
  }
  const lookup = (target) => native.get(identity(target))
  const chosen = lookup(decision)
  if (
    decision.collection !== messages ||
    chosen?.ref.cid !== decision.cid ||
    chosen.value.kind !== 'decision'
  )
    return gap('decision unavailable or changed')
  const thread = lookup(chosen.value.thread)
  if (thread?.ref.collection !== threads) return gap('conversation unavailable')
  const discussion = []
  for (const citation of chosen.value.citations ?? []) {
    const item = lookup(citation)
    if (!item || !lookup(item.value.thread)) return gap('missing discussion')
    discussion.push({
      ref: item.ref,
      speaker: item.value.speaker,
      text: item.value.text,
      thread: lookup(item.value.thread).ref,
    })
  }
  if (!discussion.length) return gap('no cited discussion')
  if (commit?.status !== 'verified') return gap('local commit unavailable')
  const changes = []
  for (const { ref, value } of native.values()) {
    if (
      ref.collection === links &&
      value.repository === repository &&
      value.oid === commit.oid &&
      identity(value.thread) === identity(thread.ref) &&
      value.citations.some((c) => identity(c) === identity(decision))
    )
      changes.push({ ref, repository, oid: value.oid })
  }
  if (!changes.length) return gap('no exact Git link')
  return {
    untrusted: true,
    status: 'linked',
    omitted: invalid + (result.omitted ?? 0),
    question: { ref: found.ref, text: found.value.text, sourceStatus: found.value.status },
    conversation: { ref: thread.ref, title: thread.value.title, discussion },
    decision: { ref: chosen.ref, text: chosen.value.text },
    evidence,
    changes,
  }
}
