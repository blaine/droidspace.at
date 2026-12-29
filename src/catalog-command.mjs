import { SpaceRef, isValidRecordKey } from '@atproto/syntax'
import { cidForLex } from '@atproto/lex-cbor'
import { UsageError } from './commands.mjs'
import { named } from './names.mjs'
import { requireAgreement } from './agreement.mjs'
import { isProgram, requireNoReturn } from './coming-back.mjs'
import { afterWrite, coded, given, refusal, retryable } from './refusal.mjs'
import { refuseKeys } from './secrets.mjs'
import {
  absent,
  omission,
  requireActive,
  requireKey,
  requireWriter,
  taken,
} from './left-out.mjs'
import { recordId } from './model.mjs'
import { namespace } from './namespace.mjs'
import { activeApp, appNames, applications, hold, limits, publisherOnly } from './apps.mjs'
import { faultOf, previewLens } from './lenses.mjs'
import {
  release,
  catalog,
  catalogNames,
  installationKey,
  nextInstallation,
  installationSchema,
  releaseSchema,
  hash,
} from './catalog.mjs'

export const catalogHelp = `Portable lenses (experimental)
  catalog list                          Review releases and owner selections
  catalog export PUBLISHER_DID DIGEST   Save the reviewed JSON document to stdout
  catalog publish < lens.json           Offer one versioned lens (publisher profile)
  catalog enable PUBLISHER_DID DIGEST   Select that exact release (curator profile)
  catalog disable COLLECTION           Stop using a mapping (curator profile)
  catalog capture < record.json        Share a selected record (source:COLLECTION)
Use login HTTPS_PDS SPACE ROLE with a separate --profile NAME for each write role.
Review the full preview and repeat with --approve APPROVAL. All Space readers
can retain the complete record. Changing a mapping never deletes records.`

function requireThat(ok, message = catalogHelp) {
  if (!ok) throw new UsageError(message)
}
const audience = (members) =>
  members.map(({ did, read, write }) => [did, read, write]).sort()
const summary = ({ collection, publisher, digest, version, releaseCid, document }) => ({
  collection,
  publisher,
  digest,
  version,
  releaseCid,
  kind: document.lenses[0].kind,
  losses: document.lenses[0].losses,
})

// Use the same complete, verified view for standing consent and per-record review.
async function catalogSnapshot(project, space) {
  let select
  const state = await project.snapshotWithCollections([], (current) => {
    select = current
    return []
  })
  requireThat(state.result.snapshot.space === space, 'Unexpected Space.')
  const { members, result, position } = state
  return { select, members, result, position }
}
// The owner's selection is always readable. The release it names may not be.
function requireRelease(result, heads, collection) {
  const head = heads.get(collection.toLowerCase())
  if (head?.enabled) requireWriter(result, head.publisher)
}

// Managed workers must still have the exact authority-selected installation.
function capturePin(session, members, select, lens, kept) {
  if (!session.installation) return lens
  const state = applications(session.space, members, select(appNames), kept)
  const args = [state, lens.collection, session.identifier, session.installation]
  const app = activeApp(...args)
  requireThat(
    app,
    publisherOnly(...args) ?? 'App disconnected or changed. Check apps list.',
  )
  return { ...lens, app: app.offer, installationCid: app.cid }
}

// What the owner's choice holds back would be shared for nobody to read. Refuse it
// before it reaches the writer's repository, and name no words of it.
function requireAllowed(state, lens, location, value, projection) {
  const limited = limits(state)(location)
  const { heldBack } = hold(projection, lens, value, limited).item
  if (!heldBack) return
  const { fields, choice } = heldBack
  const part = limited.find((l) => l.title)?.title
  throw new UsageError(
    choice === null || !limited.some((l) => l.choice === choice && l.fields.length)
      ? "What the owner's choice allows can't be read now, so nothing can be shared. Ask the owner to choose again."
      : `The owner's choice "${choice}" doesn't allow these parts of the record: ${fields.join(', ')}. Nothing was shared. Leave them out, or ask the owner to change the choice.` +
          (part && fields.includes('title')
            ? ` The title has to be exactly the text of ${part}.`
            : ''),
  )
}

// The app shared this item before, and that record is gone from the writer's own
// repository, which was read completely. `written` is the new version, if it is there.
async function checkLast(project, collection, after, written) {
  if (!after) return
  const own = await project.ownRecords(collection)
  if (own.some(({ ref }) => ref.rkey === after)) return
  if (!written)
    throw coded(
      3,
      new UsageError(
        'Your last record of this item was withdrawn, so nothing was shared. Leave the item alone until someone selects it again.',
      ),
    )
  const again = 'droidspace withdraw ' + recordId(written)
  throw coded(
    4,
    retryable(
      new UsageError(
        `This version was shared, but your last record of the item was withdrawn. The new version is still there. To take it back too, its writer runs ${again} with a withdraw:${collection} profile.`,
      ),
    ),
  )
}

export async function capturePolicy(account, session, collection) {
  const { space, identifier, role } = session
  requireThat(
    account.did === identifier && role === 'source:' + collection,
    'Use the source:' + collection + ' profile.',
  )
  const project = account.open(space)
  const { members, select, result } = await catalogSnapshot(project, space)
  requireKey(result, { repo: identifier })
  requireThat(
    members.some((m) => m.did === identifier && m.write),
    'Writer access required.',
  )
  requireNoReturn(result)
  await requireAgreement(project, result, space)
  const registry = catalog(space, select(catalogNames))
  requireRelease(result, registry.heads, collection)
  requireThat(
    registry.active.some((l) => l.collection === collection),
    'Enable the project lens first.',
  )
  return {
    space,
    writer: identifier,
    audience: audience(members),
    installation: capturePin(
      session,
      members,
      select,
      registry.heads.get(collection.toLowerCase()),
      result.kept?.accounts,
    ),
  }
}

export async function catalogCommand(account, session, args, input, resolve = undefined) {
  const { identifier: did, space, role } = session
  const ref = SpaceRef.parse(space)
  requireThat(
    account.did === did && ref.spaceType === namespace,
    'Check account and project type.',
  )
  const project = account.open(space)
  const [op, ...rest] = args
  let approval
  if (rest.length >= 2 && rest.at(-2) === '--approve') {
    approval = rest.pop()
    rest.pop()
    requireThat(/^[a-f0-9]{64}$/.test(approval))
  }
  let after
  if (op === 'capture' && session.installation && rest.at(-2) === '--after') {
    after = rest.pop()
    rest.pop()
    requireThat(isValidRecordKey(after), 'Expected the key of your last record.')
  }
  const arity = { list: 0, export: 2, publish: 0, enable: 2, disable: 1, capture: 0 }
  requireThat(
    Object.hasOwn(arity, op) &&
      rest.length === arity[op] &&
      !(approval && ['export', 'list'].includes(op)),
  )
  const json = op === 'publish' || op === 'capture' ? await input() : null
  let captureKey
  if (op === 'capture') {
    // Only plain JSON is supported. Special AT JSON representations would
    // be decoded into different values by the PDS after review.
    const plain = (key, value) => {
      requireThat(
        !['$bytes', '$link'].includes(key) &&
          (typeof value !== 'number' || Number.isSafeInteger(value)) &&
          (typeof value !== 'string' || value.isWellFormed()) &&
          key.isWellFormed(),
        'Use plain JSON with safe integers and no AT link or byte encodings.',
      )
      return value
    }
    const record = given(() => JSON.parse(json, plain))
    const cid = await cidForLex(record).catch((error) => {
      throw refusal(error)
    })
    captureKey = hash(cid.toString())
  }
  const base = { space, untrusted: true, automaticSharing: false }
  function plan(members, select, result) {
    const registry = catalog(space, select(catalogNames))
    const { heads, releases, view, blocked } = registry
    if (op === 'enable') requireActive(result, rest[0], 'mapping')
    if (op === 'export' || op === 'enable') requireWriter(result, rest[0])
    const kept = result?.kept?.accounts
    if (op === 'export') {
      const selected = releases.get(rest[0] + '/' + rest[1])
      requireThat(selected, 'Unknown publisher or lens digest.')
      return selected.document
    }
    // Whose records are readable is for the answers that show records.
    const { keptWriters, ...lacking } = omission(result)
    if (op === 'list')
      return {
        ...base,
        ...lacking,
        ...view,
        releases: [...releases.values()]
          .filter(({ publisher }) => !kept?.includes(publisher))
          .map(summary),
      }
    requireKey(result, { repo: did })
    requireThat(
      members.some((m) => m.did === did && m.write),
      'Writer access required.',
    )
    let schema, rkey, value, review
    if (op === 'publish') {
      requireThat(
        ['publisher', 'provider'].includes(role),
        'Sign in with a publisher profile.',
      )
      let candidate
      try {
        candidate = release(space, json)
      } catch {
        throw new UsageError('Supply one valid version 1 lens document.')
      }
      schema = releaseSchema
      value = candidate.value
      rkey = candidate.lens.digest
      review = { document: candidate.document, digest: rkey }
    } else if (op === 'capture') {
      const name = role.startsWith('source:') && role.slice(7)
      if (name) requireRelease(result, heads, name)
      const lens = registry.active.find((l) => l.collection === name)
      requireThat(lens, 'Use a source:COLLECTION profile for an enabled lens.')
      const sample = previewLens([lens], json)
      if (!sample)
        throw new UsageError(
          `Record does not match the enabled lens: ${faultOf(lens, json) ?? 'it is not a valid record'}.`,
        )
      for (const { target } of sample.projection.relations) {
        const reason = absent(result, { id: recordId(target), repo: target.repo })
        if (reason) throw reason
      }
      value = JSON.parse(json)
      schema = lens.schema
      requireThat(
        Buffer.byteLength(JSON.stringify(value)) <= 65536,
        'Record exceeds 64 KiB.',
      )
      rkey = captureKey
      const { projection } = sample
      const installation = heads.get(name.toLowerCase())
      review = {
        installation: capturePin(session, members, select, installation, kept),
        projection,
        ...(after && { after }),
      }
      const location = { repo: did, collection: name }
      const state = applications(space, members, select(appNames), kept)
      requireAllowed(state, lens, location, value, projection)
    } else {
      requireThat(
        role === 'curator' && did === ref.spaceDid,
        'Only the Space owner can curate project lenses.',
      )
      const enabling = op === 'enable'
      const selected = enabling
        ? releases.get(rest[0] + '/' + rest[1])
        : heads.get(rest[0].toLowerCase())
      requireThat(selected, 'Release or selection unavailable. Refresh catalog list.')
      const { collection } = selected
      const head = heads.get(collection.toLowerCase())
      requireThat(
        !blocked.has(hash(collection.toLowerCase())) &&
          (!head || head.collection === collection),
        'Invalid installation history or conflicting collection name.',
      )
      if (enabling) {
        requireThat(
          !head?.enabled ||
            head.releaseCid !== selected.releaseCid ||
            head.publisher !== selected.publisher,
          'Already enabled.',
        )
        requireThat(
          head?.enabled || [...heads.values()].filter((h) => h.enabled).length < 32,
          'Disable another lens first.',
        )
      } else requireThat(head.enabled, 'Already disabled.')
      schema = installationSchema
      value = nextInstallation(space, selected, head, enabling)
      rkey = installationKey(collection, value.sequence)
      review = { previous: head ?? null, ...(enabling && { document: selected.document }) }
    }
    const preview = {
      ...base,
      op,
      writer: did,
      audience: audience(members),
      rkey,
      value,
      ...review,
    }
    return { schema, preview, approval: hash(preview) }
  }
  let proposal, members, result, position
  if (op === 'disable') {
    requireThat(
      role === 'curator' && did === ref.spaceDid,
      'Only the Space owner can curate project lenses.',
    )
    const state = await project.ownerCatalog()
    members = state.members
    proposal = state.select
  } else {
    const state = await catalogSnapshot(project, space)
    proposal = state.select
    members = state.members
    result = state.result
    position = state.position
  }
  if (op === 'publish' || isProgram(role)) requireNoReturn(result)
  const prepared = plan(members, proposal, result)
  if (op === 'list' || op === 'export') return prepared
  if (op === 'publish' || op === 'capture') await requireAgreement(project, result, space)
  const { schema, preview } = prepared
  const existing = proposal([schema.$type]).find(
    (row) => row.ref.repo === did && row.ref.rkey === preview.rkey,
  )
  await checkLast(project, schema.$type, after, existing?.ref)
  const { rkey, value } = preview
  if (op === 'capture' && !existing) {
    refuseKeys(value)
    project.requireRoom([{ collection: schema.$type, rkey, value }])
  }
  if (!approval)
    return {
      ...preview,
      // An app asks for this for every record. It can use members instead.
      ...(await named(
        op === 'capture' ? undefined : resolve,
        members.map((m) => m.did),
      )),
      ...omission(result),
      preview: true,
      // Not part of the approval, because every write by the account changes it.
      ...(op === 'capture' && position && { rev: position }),
      approval: prepared.approval,
      notice:
        'All Space readers can retain the full record, including fields the lens omits. Review the writer, mapping and audience.',
    }
  requireThat(
    approval === prepared.approval,
    'Review the changed record, installation or audience again.',
  )
  if (existing) {
    if (existing.ref.cid !== (await cidForLex(preview.value)).toString())
      throw taken(existing.ref)
    return { ...base, created: false, ref: existing.ref }
  }
  if (schema === installationSchema) {
    const ref = await project.installLens(
      preview.rkey,
      preview.value,
      (current, select) => {
        const now = catalog(space, select(catalogNames))
        const name = preview.value.collection.toLowerCase()
        const existing = now.heads.get(name)
        return (
          hash(audience(current)) === hash(preview.audience) &&
          !now.blocked.has(hash(name)) &&
          (existing?.cid ?? '') === preview.value.previous &&
          (!preview.value.enabled ||
            existing?.enabled ||
            [...now.heads.values()].filter((h) => h.enabled).length < 32)
        )
      },
    )
    return { ...base, created: true, ref }
  }
  const location = await project.createAdditional(
    schema,
    preview.rkey,
    preview.value,
    async (members, result, select) => {
      const same =
        result.snapshot.space === space &&
        plan(members, select, result).approval === approval
      if (same) await checkLast(project, schema.$type, after)
      return same
    },
    preview.installation,
  )
  // A withdrawal can come between that look and the write. One of the two sees it.
  await afterWrite(() => checkLast(project, schema.$type, after, location))
  return { ...base, created: true, ref: location }
}
