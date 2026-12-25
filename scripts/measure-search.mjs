// How often a question gets a match, a partial lead or nothing, with this
// repository's documentation as the records. The questions were fixed before a
// rule for more word endings was tried. Do not adjust them to a rule.
// Compare two versions with the path of another checkout.
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const here = resolve(import.meta.dirname, '..')
const list = process.argv.includes('--list')
const root = resolve(process.argv.slice(2).find((arg) => arg !== '--list') ?? here)
const { queryMemory } = await import(join(root, 'src/memory.mjs'))
const questions = {
  unrelated: [
    'why is the coffee machine in the kitchen broken',
    'who ordered the missing office chairs last week',
    'when does the library stop lending books on sunday',
    'how much does the new parking permit cost',
    'what time is the team lunch on friday',
    'which hotel did we book for the conference in lisbon',
    'can someone water the plants while I am away',
    'where do I return a rented bicycle',
    'how long should bread dough rest before baking',
    'why does my neighbour play loud music at night',
    'what is the best way to train for a marathon',
    'did the plumber fix the leaking bathroom sink',
    'is the printer on the second floor out of paper',
    'how do I change the battery in the smoke alarm',
    'who won the chess match yesterday',
    'what should we read for the next book club',
    'how do I renew my passport before the trip',
    'why did the train to the airport leave late',
    'does the gym open early on public holidays',
    'where can I find a good recipe for lentil soup',
  ],
  'unrelated, inflected': [
    'why is the washing machine leaking again',
    'who was painting the garden fence',
    'how are the children getting to school',
    'is anybody cooking dinner tonight',
    'when was the car last serviced',
    'why were the flights delayed',
    'how do I stop the dog barking',
    'are tickets selling out for the concert',
    'who is walking the dogs tomorrow',
    'what was served at the wedding',
  ],
  // Written later, again before the rule ran on them. It let one of them through
  // and was not adopted.
  'unrelated, held out': [
    'why are the neighbours planning a party',
    'who is running the marathon this year',
    'how much are eggs selling for',
    'when did the rain stop falling',
    'is the baby sleeping yet',
    'why was the football match cancelled',
    'are the shops closing early today',
    'who keeps taking my umbrella',
    'what are we making for breakfast',
    'when is the bus stopping at the station',
  ],
  related: [
    'why does a citation stop working after a lens upgrade',
    'how do I disconnect an app from the space',
    'what happens when a writer loses access',
    'how do I rotate the slack token for the connector',
    'can a reader export the project history',
    'why was my github conversation too large to import',
    'how do we back up an operator console',
    'does the manager profile need a github login',
    'how are duplicate captures of a topic handled',
    'which records does the archive leave out',
  ],
  // Asked with another form of the words in the file that answers it.
  'related, other word form': [
    ['does installing an app expose existing records', 'apps.md'],
    ['who approves publishing a lens', 'lenses.md'],
    ['does deleting a github issue remove the shared copies', 'github.md'],
    ['what makes a quoted citation resolve', 'memory.md'],
    ['how is a superseding observation ordered', 'memory.md'],
    ['what gets logged by the practice space', 'practice.md'],
    ['is disconnecting an app revoking its access', 'apps.md'],
    ['how do I keep notion imports from omitting comments', 'notion.md'],
    ['how are conversations skipped when syncing github', 'github.md'],
    ['can joining readers see earlier messages', 'README.md'],
  ],
}
const space = 'at:space/did:web:docs.example.org/at.droidspace.project/docs'
let made = 0
function resource(name, parts) {
  const id = String(++made).padStart(64, '0')
  const passages = parts.map((text, i) => ({
    field: i ? 'comment' : 'title',
    anchor: 'p' + i,
    citation: id + i,
    text,
  }))
  const ref = { space, repo: 'did:web:docs.example.org', collection: name, rkey: id }
  return { id, source: name, title: parts[0], ref, passages, relations: [] }
}
const paragraphs = (text) => text.split(/\n\n+/).filter(Boolean)
const files = readdirSync(join(here, 'docs')).filter((f) => f.endsWith('.md'))
const texts = ['../README.md', ...files].map((f) => [
  f.replace('../', ''),
  readFileSync(join(here, 'docs', f), 'utf8'),
])
const corpora = {
  sections: texts.flatMap(([name, text]) =>
    text.split(/\n(?=## )/).map((part) => resource(name, paragraphs(part))),
  ),
  files: texts.map(([name, text]) => resource(name, paragraphs(text))),
}
for (const [size, resources] of Object.entries(corpora)) {
  console.log(resources.length + ' ' + size)
  for (const [group, asked] of Object.entries(questions)) {
    const counts = { match: 0, partial: 0, none: 0 }
    const reached = []
    let right = 0
    for (const entry of asked) {
      const [question, file] = [entry].flat()
      const view = { resources, omitted: 0, space, apps: [] }
      const { outcome, matches, partials } = queryMemory(view, question)
      counts[outcome]++
      if (outcome !== 'none') reached.push(outcome + ': ' + question)
      if ([...matches, ...partials].some((hit) => hit.source === file)) right++
    }
    const { match, partial, none } = counts
    console.log(
      '  ' +
        group +
        ': match ' +
        match +
        ', partial ' +
        partial +
        ', none ' +
        none +
        (Array.isArray(asked[0]) ? ', from the right file ' + right : ''),
    )
    if (group.startsWith('unrelated') || list)
      for (const line of reached) console.log('      ' + line)
  }
}
