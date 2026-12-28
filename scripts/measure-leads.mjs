// What a question gets from a crowded Space: a match, a partial lead, leads that
// only share words, or nothing. The questions were written by someone who had the
// records but not the search code, except the loose ones. The rule was chosen on
// the set called read, then run once on the set called unread. Now that both are
// known, a new rule needs new questions. Do not adjust these to a rule.
// Use node scripts/measure-leads.mjs [QUESTIONS.json] [--list]
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { batches, issues } from './practice-noise.mjs'
import { queryMemory } from '../src/memory.mjs'

const list = process.argv.includes('--list')
const file =
  process.argv.slice(2).find((arg) => arg !== '--list') ??
  join(import.meta.dirname, 'search-questions.json')
const space = 'at:space/did:web:practice.example.org/at.droidspace.project/practice'
const message = 'at.droidspace.project.message'
const resources = []
// The key in the question file, without the place: the same thing happens at three.
const about = new Map()
const topic = (key) => key.replace(/-\d\//, '/')
function add(key, source, kind, parts, links = {}) {
  const id = String(resources.length + 1).padStart(64, '0')
  const passages = parts.map(([field, text], i) => ({
    field,
    anchor: id + i,
    citation: id + i,
    text,
  }))
  const native = source === 'droidspace' && kind !== 'thread'
  resources.push({
    id,
    source,
    kind,
    title: parts[0][1].slice(0, 140),
    ref: { space, repo: 'did:web:writer.example.org', collection: message, rkey: id },
    ...(native && { messageId: id }),
    passages,
    relations: Object.entries(links).map(([kind, id]) => ({ kind, status: 'linked', id })),
  })
  about.set(id, topic(key))
  return id
}
for (const batch of batches) {
  const threads = batch.exchanges.map(({ title, prompt, reply }, i) => {
    const key = batch.key + '/' + i
    const thread = add(key, 'droidspace', 'thread', [['thread', title]])
    const say = (name, kind, text, links) =>
      add(name, 'droidspace', kind, [[kind, text]], { thread, ...links })
    say(key, 'answer', reply, { replyTo: say(key, 'prompt', prompt) })
    return say
  })
  const [first, ...others] = threads
  if (batch.decision) {
    first(batch.key + '/alternative', 'alternative', batch.alternative)
    first(batch.key + '/decision', 'decision', batch.decision)
  }
  for (const [i, note] of batch.notes.entries())
    others[i](batch.key + '/note-' + i, 'observation', note)
  if (batch.handoff) {
    const line = (l) => (typeof l === 'function' ? l('dsc1_' + '0'.repeat(64)) : l)
    first(batch.key + '/handoff', 'observation', batch.handoff.map(line).join('\n'))
  }
}
for (const [number, title, description, comment] of issues)
  add('OPS-' + number, 'org.example.issue', 'issue', [
    ['title', title],
    ['description', description],
    ['comment', comment],
  ])

const groups = new Map()
for (const { set, group: name, question, answers } of JSON.parse(
  readFileSync(file, 'utf8'),
)) {
  const group = [name, set].filter(Boolean).join(', ')
  if (!groups.has(group)) groups.set(group, [])
  const view = { resources, omitted: 0, space, apps: [] }
  const { outcome, matches, partials, leads = [] } = queryMemory(view, question)
  const right = new Set(answers.map(topic))
  // A question and decisions beside a hit are as visible as the hit.
  const at = [...matches, ...partials, ...leads].findIndex((hit) =>
    [hit, hit.question, hit.reply, ...(hit.decisions ?? [])].some(
      (shown) => shown && right.has(about.get(shown.id)),
    ),
  )
  groups.get(group).push({ question, outcome, leads: leads.length, at })
}
console.log(resources.length + ' records')
for (const [group, rows] of groups) {
  const count = (test) => rows.filter(test).length
  const answerable = group.startsWith('answerable')
  console.log(
    group +
      ', ' +
      rows.length +
      ' questions: ' +
      ['match', 'partial', 'none']
        .map((outcome) => outcome + ' ' + count((r) => r.outcome === outcome))
        .join(', ') +
      (answerable
        ? ' · the answer first in ' +
          count((r) => r.at === 0) +
          ', in the first five in ' +
          count((r) => r.at >= 0 && r.at < 5) +
          ', not shown in ' +
          count((r) => r.at < 0)
        : ' · misleading leads in ' + count((r) => r.leads)),
  )
  if (list)
    for (const { question, outcome, leads, at } of rows)
      console.log(
        '  ' + [outcome, leads + ' leads', 'answer ' + (at + 1), question].join(' · '),
      )
}
