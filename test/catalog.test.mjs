import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { withProject } from './trail-network.mjs'
import { catalog, catalogNames } from '../src/catalog.mjs'
import { catalogCommand } from '../src/catalog-command.mjs'
import { memoryCommand } from '../src/evidence.mjs'
import { memory, queryMemory, resolveCitation } from '../src/memory.mjs'
import { loadLenses } from '../src/lenses.mjs'
import { fileURLToPath } from 'node:url'
import { snapshotCache } from '../src/cache.mjs'
import { installationCollection, releaseCollection } from '../src/namespace.mjs'
import { loginTarget, profileTarget, targetSpace } from '../src/profile.mjs'
import { convert, sample } from '../examples/community/discourse.mjs'

const file = fileURLToPath(new URL('../examples/community/discourse.json', import.meta.url))
const json = await readFile(file, 'utf8')
const [local] = await loadLenses(file)
const name = local.collection
const body = JSON.stringify(convert(sample))

test('new OAuth grants are scoped per collection and keep existing clients unchanged', () => {
  const space = 'at:space/did:web:team.example/at.droidspace.project/test'
  for (const role of ['owner', 'writer', 'reader'])
    assert(!loginTarget(space, role).scope.includes('lens'))
  for (const [role, collection] of [
    ['publisher', releaseCollection],
    ['curator', installationCollection],
    ['source:' + name, name],
  ]) {
    const { scope } = profileTarget(space, role)
    const params = new URLSearchParams(scope.split('?')[1])
    assert.deepEqual(params.getAll('collection'), [collection])
    assert.deepEqual(
      params.getAll('action'),
      role === 'curator' ? ['read', 'create', 'update'] : ['read', 'create'],
    )
    assert(!params.has('manage'))
  }
  assert.throws(() =>
    targetSpace({ role: 'curator', target: space }, 'did:web:other.example'),
  )
  for (const collection of [
    '*',
    'at.droidspace.project.message',
    installationCollection,
    releaseCollection,
    'com.atproto.repo.test',
    'bad&action=delete',
  ])
    assert.throws(() => profileTarget(space, 'source:' + collection))
})

test(
  'a second PDS publishes a lens, the owner curates it and a third reads it with no local configuration',
  { timeout: 150000 },
  async (t) => {
    await withProject(async (lab) => {
      const { space, bob, alice, app, catalogAccount, settle } = lab
      const cache = snapshotCache()
      t.after(() => cache.clear())
      const reader = lab.open(cache)
      const inspect = () => memory(reader, space)
      async function commands(role, owner) {
        const account = await catalogAccount(role, owner)
        const session = { identifier: account.did, role, space }
        return (args, json, approval) =>
          catalogCommand(
            account,
            session,
            approval ? [...args, '--approve', approval] : args,
            () => json,
          )
      }
      const publisher = await commands('publisher')
      const curator = await commands('curator')
      const impostor = await commands('curator', false)
      const capture = await commands('source:' + name)
      async function write(command, args, json) {
        const preview = await command(args, json)
        assert(preview.preview)
        const result = await command(args, json, preview.approval)
        await settle()
        return result
      }
      const source = await app(name)
      await source.createRecord(convert(sample), 'existing')
      await settle()
      assert.equal((await inspect()).resources.length, 0)
      const first = await write(publisher, ['publish'], json)
      assert.equal(first.ref.repo, bob)
      assert.equal(first.ref.rkey, local.digest)
      assert.equal((await write(publisher, ['publish'], json)).created, false)
      const enable = ['enable', bob, local.digest]
      assert.deepEqual(await curator(['export', bob, local.digest]), JSON.parse(json))
      assert.equal((await curator(['list'])).releases[0].digest, local.digest)
      await assert.rejects(curator(['export', alice, local.digest]), /Unknown publisher/)
      assert.equal((await inspect()).resources.length, 0)
      await assert.rejects(impostor(enable), /owner/)
      await assert.rejects(capture(['capture'], body), /enabled/)
      const approval = await curator(enable)
      assert.equal(approval.document.lenses[0].collection, name)
      const fake = await app(installationCollection)
      await fake.createRecord(approval.value, approval.rkey)
      await settle()
      assert.equal((await inspect()).resources.length, 0)
      const enabled = await write(curator, enable)
      assert.equal(enabled.ref.repo, alice)
      const found = await inspect()
      const hit = queryMemory(found, 'winter timetable').matches[0]
      assert.equal(found.catalog.entries[0].status, 'enabled')
      assert.equal(hit.lens.publisher, bob)
      assert.equal(hit.lens.origin, 'project')
      assert.equal(
        resolveCitation(await memory(lab.open(), space), hit.citation).passage.text,
        hit.text,
      )
      const pinned = await memory(reader, space, [local])
      assert.deepEqual(pinned.catalog.entries.map((e) => e.status).sort(), [
        'local',
        'overridden',
      ])
      assert.equal(pinned.resources.length, 1)
      for (const extra of [{ $bytes: 'YWJj' }, { $link: first.ref.cid }, 3.5]) {
        await assert.rejects(
          capture(['capture'], JSON.stringify({ ...JSON.parse(body), extra })),
          /plain JSON/,
        )
      }
      const current = await capture(['capture'], body)
      await assert.rejects(
        capture(['capture'], body.replace('winter', 'summer'), current.approval),
        /changed/,
      )
      assert.equal((await write(capture, ['capture'], body)).created, true)
      assert.equal((await write(capture, ['capture'], body)).created, false)
      const upgrade = JSON.parse(json)
      upgrade.lenses[0].version = 2
      const next = await write(publisher, ['publish'], JSON.stringify(upgrade))
      assert(resolveCitation(await inspect(), hit.citation))
      const stale = await curator(['disable', name])
      await write(curator, ['enable', bob, next.ref.rkey])
      await assert.rejects(curator(['disable', name], null, stale.approval), /changed/)
      await assert.rejects(capture(['capture'], body, current.approval), /changed/)
      assert.equal(resolveCitation(await inspect(), hit.citation), null)
      const quote = () => memoryCommand(reader, space, ['quote', hit.citation], [])
      const earlier = await quote()
      assert.equal(earlier.passage.text, hit.text)
      assert.equal(earlier.earlierMapping.digest, local.digest)
      assert.equal(earlier.earlierMapping.current.digest, next.ref.rkey)
      await write(curator, ['disable', name])
      await assert.rejects(quote(), /Citation unavailable/)
      assert.equal((await inspect()).resources.length, 0)
      assert.equal((await inspect()).catalog.entries[0].status, 'disabled')
      const admin = (await catalogAccount('curator')).open(space)
      const state = await admin.ownerCatalog()
      const decisions = state.select(catalogNames)
      const rows = decisions.filter((row) => !row.ref.rkey.endsWith('-3'))
      assert.equal(catalog(space, rows).view.invalid, 1)
      assert.equal(catalog(space, rows).heads.size, 0)
      assert.equal(
        catalog(space, decisions.toReversed()).view.entries[0].status,
        'disabled',
      )
      // A stale publisher pin is checked after the final owner review.
      const actor = (await catalogAccount('curator')).open(space)
      const bad = { ...stale.value, enabled: true, releaseCid: enabled.ref.cid }
      await assert.rejects(
        actor.installLens(stale.rkey, bad, () => true),
        /release changed/i,
      )
      await write(curator, enable)
      assert(resolveCitation(await inspect(), hit.citation))
      const edit = await app(releaseCollection, ['update'])
      await edit.putRecord({ ...approval.value, $type: releaseCollection }, local.digest)
      await settle()
      const revoked = await inspect()
      assert.equal(revoked.resources.length, 0)
      assert.equal(revoked.catalog.entries[0].status, 'unavailable')
      assert.equal(revoked.catalog.invalid, 1)
      // Prove that a missing publisher cannot block disable. The owner
      // transport below exposes no general snapshot or writer lookup.
      const restricted = {
        did: alice,
        open: () => ({ ownerCatalog: admin.ownerCatalog, installLens: admin.installLens }),
      }
      const localDisable = (args, _json, approval) =>
        catalogCommand(
          restricted,
          { identifier: alice, space, role: 'curator' },
          approval ? [...args, '--approve', approval] : args,
        )
      await write(localDisable, ['disable', name])
      assert.equal((await inspect()).catalog.entries[0].status, 'disabled')
    })
  },
)
