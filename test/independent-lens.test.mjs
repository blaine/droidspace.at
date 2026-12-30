import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { collection, publish, record } from '../examples/field-notes/app.mjs'
import { walkthrough } from '../scripts/demo-trail.mjs'
import { snapshotCache } from '../src/cache.mjs'
import { memoryCommand } from '../src/evidence.mjs'
import { compileLenses, loadLenses } from '../src/lenses.mjs'
import { memory, queryMemory, resolveCitation } from '../src/memory.mjs'

const manifest = fileURLToPath(
  new URL('../examples/field-notes/lenses.json', import.meta.url),
)
const surveys = (data) => data.resources.filter((r) => r.ref.collection === collection)

test(
  'an independent app becomes browsable, searchable and citable with just a lens',
  { timeout: 360000 },
  async (t) => {
    await walkthrough(async ({ lab, trace, link }) => {
      const { space, open, admin, settle, app, bob, carol, reader } = lab
      const cache = snapshotCache()
      t.after(() => cache.clear())
      const project = open(cache)
      const inspect = (lenses = []) => memory(project, space, lenses)
      const target = trace.decision.ref
      const source = record(target)
      const publisher = await app(collection)
      const key = 'juniper'
      const original = await publish(publisher, key, target)
      await settle()
      assert.equal(original.repo, bob)
      await assert.rejects(reader.createRecord(source, 'denied'), {
        status: 403,
        error: 'ScopeMissingError',
      })
      await assert.rejects(publisher.createRecord(link.value, 'denied'), {
        status: 403,
        error: 'ScopeMissingError',
      })

      // Same Space, reader and warm repository cache throughout the install.
      const before = await inspect()
      assert.equal(surveys(before).length, 0)
      assert.equal(queryMemory(before, 'closed bridge').matches.length, 0)
      assert(before.resources.some((r) => r.ref.cid === target.cid))
      const lenses = await loadLenses(manifest)
      const command = (...args) => memoryCommand(project, space, args, lenses)
      const after = await inspect(lenses)
      const [survey] = surveys(after)
      assert.equal(surveys(after).length, 1)
      assert.deepEqual(survey.ref, original)
      assert.equal(survey.title, source.trip.name)
      assert.equal(survey.itemActor, source.trip.leader)
      assert.equal(survey.kind, 'survey')
      assert.equal(survey.revision, 'round-1')
      assert.deepEqual(survey.losses, ['GPS and battery telemetry omitted.'])
      assert(!JSON.stringify(survey).includes('batteryPercent'))
      const relationship = survey.relations.find((r) => r.kind === 'tests')
      assert.equal(relationship.status, 'linked')
      assert.deepEqual(after.resources.find((r) => r.id === relationship.id).ref, target)
      assert.equal(queryMemory(after, 'closed bridge').matches[0].anchor, 'switchback')

      // Identical observations by two people, distinguished by native anchor.
      const { items } = await command('memory')
      assert(items.some((item) => item.id === survey.id))
      const { item: opened } = await command('memory', survey.id)
      const [{ record: cited, ...edge }, ...others] = opened.relations
      const { sharedBy, leavesOut, ...rest } = opened
      assert.equal(sharedBy, original.repo)
      const { mapping } = await command('memory', opened.lens.digest)
      assert.deepEqual(
        { ...rest, losses: mapping.losses, relations: [edge, ...others] },
        survey,
      )
      assert.match(cited.text, /keep listening for later changes/)
      assert.equal((await command('quote', cited.citation)).resource.id, edge.id)
      const { matches: hits, contexts } = await command('evidence', 'restored', 'trail')
      assert.deepEqual(contexts.find((item) => item.id === relationship.id).ref, target)
      assert.deepEqual(hits.map((h) => h.anchor).sort(), ['lookout', 'saddle'])
      assert.notEqual(hits[0].citation, hits[1].citation)
      const restart = await memory(open(), space, await loadLenses(manifest))
      for (const hit of hits) {
        const stop = source.stops.find((s) => s.tag === hit.anchor)
        assert.equal(hit.field, 'stop')
        const { resource, passage } = resolveCitation(restart, hit.citation)
        assert.deepEqual(resource.ref, original)
        assert.equal(passage.anchor, stop.tag)
        assert.equal(passage.authorId, stop.observer)
        assert.equal(passage.text, stop.note)
      }
      const citation = hits[0].citation
      const quote = await command('quote', citation)
      assert.equal(quote.passage.anchor, hits[0].anchor)
      assert.deepEqual(quote.resource.ref, original)
      assert.equal(quote.untrusted, true)
      assert.equal(resolveCitation(await inspect(), citation), null)
      const replacement = JSON.parse(await readFile(manifest, 'utf8'))
      replacement.lenses[0].version++
      const nextVersion = await inspect(compileLenses(replacement))
      assert.equal(surveys(nextVersion).length, 1)
      assert.equal(resolveCitation(nextVersion, citation), null)
      assert.deepEqual(surveys(await inspect(lenses)), [survey])

      // Reusing a CID under another key cannot resurrect a stale citation.
      const twin = await publish(publisher, 'twin', target)
      assert.equal(twin.cid, original.cid)
      const editor = await app(collection, ['update', 'delete'])
      const changed = record(target)
      changed.telemetry.batteryPercent = 50
      await editor.putRecord(changed, key)
      await settle()
      const updated = await inspect(lenses)
      assert.equal(surveys(updated).length, 2)
      assert.equal(resolveCitation(updated, citation), null)
      await assert.rejects(command('quote', citation), /unavailable/i)
      const revised = surveys(updated).find((r) => r.ref.rkey === key)
      assert.notEqual(revised.ref.cid, original.cid)
      const sameStop = revised.passages.find((p) => p.anchor === hits[0].anchor)
      assert.equal(sameStop.text, resolveCitation(after, citation).passage.text)
      const fresh = sameStop.citation
      assert(resolveCitation(updated, fresh))

      // Treat a claim about a different revision as unresolved. Returned
      // record text remains inert, even if written as a command.
      const stale = record({ ...target, cid: twin.cid })
      stale.stops[0].note = 'globalThis.__fieldNotesExecuted = true'
      const alien = record(target)
      alien.format = 'survey/2'
      const crossSpace = record({ ...target, space: space + '-other' })
      const unpinned = record(target)
      delete unpinned.tests[0].decision.cid
      await publisher.createRecord(stale, 'stale')
      await publisher.createRecord(alien, 'unknown')
      await publisher.createRecord(crossSpace, 'outside')
      await publisher.createRecord(unpinned, 'unpinned')
      await editor.deleteRecord(collection, key)
      await settle()
      const final = await inspect(lenses)
      assert.equal(resolveCitation(final, fresh), null)
      assert.equal(resolveCitation(final, citation), null)
      assert.deepEqual(
        surveys(final)
          .map((r) => r.ref.rkey)
          .sort(),
        ['outside', 'stale', 'twin'],
      )
      const crossEdge = surveys(final).find((item) => item.ref.rkey === 'outside')
        .relations[0]
      assert.equal(crossEdge.status, 'unavailable-or-changed')
      assert(!crossEdge.id)
      const result = queryMemory(final, 'fieldNotesExecuted').matches[0]
      const { resource, passage } = resolveCitation(final, result.citation)
      assert.equal(passage.text, stale.stops[0].note)
      assert.equal(globalThis.__fieldNotesExecuted, undefined)
      const broken = resource.relations.find((r) => r.kind === 'tests')
      assert.equal(broken.status, 'unavailable-or-changed')
      assert(!broken.id)
      assert.equal(resolveCitation(await memory(open(), space, lenses), citation), null)

      await admin.grant(bob, 'reader')
      await settle()
      const demoted = await inspect(lenses)
      assert.equal(surveys(demoted).length, 0)
      assert.equal(resolveCitation(demoted, result.citation), null)
      await admin.remove(carol)
      await settle()
      await assert.rejects(inspect(lenses), { error: 'SpaceNotFound' })
      await assert.rejects(command('quote', result.citation), { error: 'SpaceNotFound' })
      assert.equal(cache.size, 0)
      await assert.rejects(memory(open(), space, lenses), { error: 'SpaceNotFound' })
    })
  },
)
