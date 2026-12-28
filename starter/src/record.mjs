// REPLACE THIS FILE, lens.json and lexicon.json with your own record. Change the
// collection from example.orchard.task to a name in a domain that you control.
import { check } from './check.mjs'

// The owner chooses one. Say what each shares, and list every passage in lens.json
// that it allows as fields. Droidspace then holds back the rest from every reader.
// Without fields it can't, and the owner is told so. Always keep source.
// namesSource lets each report give readers the name that open() returns. The offer
// below names the source anyway. If a preset must not tell readers what the source is
// called, leave it out there, and leave the name out of the offer too.
export const presets = [
  {
    id: 'summary',
    label: 'Title and state',
    description: 'The ID, title, state and update time of each task.',
    fields: ['source', 'state'],
    namesSource: true,
  },
  {
    id: 'full',
    label: 'Task and comments',
    description:
      'The summary, and the description and all comments, with their authors if known.',
    fields: ['source', 'state', 'description', 'comment'],
    namesSource: true,
  },
]

// Shown to the owner, and compared on every run. source comes from open(). The
// manager allows 80 bytes for the name and 512 for the summary.
export const offer = (source) => ({
  app: 'example.orchard.tasks',
  version: 1,
  name: 'Task list',
  summary:
    'Tasks from ' +
    source.name +
    ' (' +
    source.id +
    '), shared on each sync. Reports of the app name this source.',
  choices: presets,
})

const text = (value, name) => {
  check(typeof value === 'string' && value.trim(), 'The task has no ' + name + '.')
  return value
}
const latest = (times) =>
  new Date(Math.max(...times.map((time) => Date.parse(time)))).toISOString()

// One observation of one item. Keep these fields, which the app relies on:
//   revision       latest update time of everything in the record, in UTC
//   revisionBasis  'source'. The app writes 'observed' when it uses its own time
//   links          as given
export function convert(item, { preset, source, links }) {
  const full = preset === 'full'
  const comments = full ? item.comments : []
  // A path in the lens needs text in every row, so a comment without an author
  // goes into a list of its own. Never invent one.
  const signed = comments.filter((c) => c.author?.trim())
  const unsigned = comments.filter((c) => !c.author?.trim())
  return {
    $type: 'example.orchard.task',
    format: 1,
    taskId: text(item.id, 'ID'),
    name: source.id + '/' + item.id,
    title: text(item.title, 'title'),
    revision: latest([item.updatedAt, ...comments.map((c) => c.updatedAt)]),
    revisionBasis: 'source',
    state: text(item.state, 'state'),
    descriptions: full && item.text ? [{ taskId: item.id, text: item.text }] : [],
    comments: signed.map(({ id, author, text }) => ({ id, author, text })),
    unsigned: unsigned.map(({ id, text }) => ({ id, text })),
    links,
  }
}
