// Disposable PDSes and invented source responses only. Never use operator settings here.
import { integrations } from '../web/integrations.mjs'
import { bindProject } from '../src/client.mjs'
import { catalogCommand } from '../src/catalog-command.mjs'
import { appCommand } from '../src/app-command.mjs'
import { compileLenses } from '../src/lenses.mjs'
import { convert, sample } from '../examples/community/discourse.mjs'
import { offer } from '../examples/community/discourse-app.mjs'
import forum from '../examples/community/discourse.json' with { type: 'json' }
import { github, lens } from '../src/github.mjs'
import { data } from './demo-linear.mjs'
import { fixture, pageId, slackFixture, slackURL } from './demo-sources.mjs'

export async function sampleSources({ alice, processAll }, clock = Date.now) {
  const space = await alice.create('sources')
  const session = (role) => ({ space, role, identifier: alice.did, profileId: 'demo' })
  await processAll()
  const project = bindProject(alice, space)
  await project.append(
    {
      threadKey: 'reconnect',
      turnKey: 'demo',
      title: 'Reconnect recovery',
      prompt: 'How do we recover missed updates?',
      reply: 'Refresh the snapshot after reconnecting.',
    },
    () => true,
  )
  await processAll()
  for (const [role, args] of [
    ['publisher', ['publish']],
    ['curator', ['enable', alice.did, lens.digest]],
  ]) {
    const send = (flags) =>
      catalogCommand(alice, session(role), [...args, ...flags], async () =>
        JSON.stringify(await github(['lens'])),
      )
    await send(['--approve', (await send([])).approval])
    await processAll()
  }
  async function publish(call, args, document) {
    const run = (flags) =>
      call(alice, session('provider'), [...args, ...flags], () => JSON.stringify(document))
    const result = await run(['--approve', (await run([])).approval])
    await processAll()
    return result.ref
  }
  // A foreign record already in the demo Space becomes discoverable when
  // the owner installs the mapping. The console never runs the provider.
  const [discourse] = compileLenses(forum)
  await alice
    .open(space)
    .createAdditional(discourse.schema, 'demo-topic', convert(sample), () => true)
  await processAll()
  const mapping = await publish(catalogCommand, ['publish'], forum)
  await publish(appCommand, ['offer', mapping.rkey], offer)
  const repo = 'orchard/maps'
  const issue = {
    id: 'I_test',
    __typename: 'Issue',
    number: 8,
    title: 'Recover missed updates',
    body: 'Refresh the snapshot on reconnect.',
    url: 'https://github.com/' + repo + '/issues/8',
    author: { login: 'plum', id: 'U_test' },
    updatedAt: '2026-05-01T00:00:00Z',
    state: 'OPEN',
    comments: { nodes: [], totalCount: 0, pageInfo: { hasNextPage: false } },
  }
  const page = (nodes) => ({
    nodes,
    totalCount: nodes.length,
    pageInfo: { hasNextPage: false },
  })
  let saved
  const lock = async (run) => run()
  const store = {
    load: () => structuredClone(saved),
    save: (value) => {
      saved = structuredClone(value)
    },
    remove: () => {
      saved = null
    },
    lock,
    singleRun: lock,
  }
  const entries = { github: repo, linear: 'DEMO-42', notion: pageId, slack: slackURL }
  return integrations(
    [
      { kind: 'manager', profile: 'manager', space },
      ...Object.entries(entries).map(([kind, item]) => ({
        space,
        kind,
        profile: kind,
        items: [item],
      })),
    ],
    {
      clock,
      login: async (kind) => ({
        session: session(kind === 'github' ? 'source:' + lens.collection : kind),
        account: alice,
      }),
      state: () => store,
      read: async () => ({
        data: {
          viewer: issue.author,
          repository: {
            id: 'R_test',
            nameWithOwner: repo,
            visibility: 'PRIVATE',
            issues: page([issue]),
            discussions: page([]),
            pullRequests: page([]),
            thread: issue,
          },
        },
      }),
      options: {
        linear: {
          env: { LINEAR_ACCESS_TOKEN: 'synthetic' },
          fetch: async () => Response.json({ data }),
        },
        slack: slackFixture().options,
        notion: fixture().options,
      },
    },
  )
}
