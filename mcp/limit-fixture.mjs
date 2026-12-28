// Separate child entry point for a test, as fixture.mjs is. One app record with
// words that the owner's choice holds back.
import { cite } from '../src/model.mjs'
import {
  conversation,
  issue,
  limitedSpace,
  mapping,
  reference,
  retitled,
  secret,
} from '../test/limited.mjs'
import { serve } from './server.mjs'

const standing = { until: '2026-01-04T00:00:00.000Z', source: 'Zephyrine team' }
const did = 'did:web:author.example.org'
const space = 'at:space/' + did + '/at.droidspace.project/example'
const s = limitedSpace(space, did, [])
const withdrawn = process.argv.includes('withdrawn')
const titles = withdrawn || process.argv.includes('titles')
const choice = titles ? reference : conversation
const lens = await s.lens(did, mapping())
await s.install(await s.offer(lens, [choice]), choice.id)
const { old, revised } = retitled()
if (titles) {
  const shared = [await s.record(did, old, 'old'), await s.record(did, revised, 'revised')]
  await s.report(did, { failing: ['old'], standing, future: old.title })
  if (withdrawn) shared.forEach(s.remove)
} else {
  // Someone cited the words while the choice still allowed them.
  const { ref } = await s.record(did, issue(), 'written-directly')
  const review = cite(ref, lens, { field: 'review', anchor: 'r1', text: secret })
  const { at: thread } = await s.say(did, 'plans', { title: 'Plans' })
  await s.say(did, 'choice', {
    thread,
    kind: 'decision',
    text: 'Check the bills: ' + review,
  })
}
await serve(
  process.argv.slice(2),
  async (profile) => ({ profile, identifier: did, space }),
  async () => ({ did, open: () => s.project, close() {} }),
)
