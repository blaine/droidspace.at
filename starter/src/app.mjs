import { check, InputError, isHash } from './check.mjs'
import {
  authorize,
  deliver,
  digest,
  document,
  history,
  linksOf,
  message,
  review,
} from './manager.mjs'
import { observe, open, published } from './observe.mjs'
import { offer } from './record.mjs'
import { block, connect, disconnect, remember, status, sync } from './sync.mjs'

// One reviewed item, without standing consent. Only this brings back an item that
// its writer withdrew.
async function share([selector, installation, id, , link], approval, context) {
  const { call, source, store } = context
  const state = store.load()
  check(!state.items?.[id]?.pending, 'This item has an unconfirmed write. Run sync first.')
  const opened = await open(source, selector)
  const consented = () => authorize(call, opened, installation)
  const pins = await consented()
  const known = (await history(call, pins, consented))[id]
  const linked = link && (await message(call, link, pins.space))
  // Without a new link, the item keeps the one that readers already have.
  const kept = !linked && known ? await linksOf(call, known.resource, pins.space) : []
  const links = linked ? [{ target: linked.target }] : kept
  const record = await observe(source, opened, id, pins.preset, links)
  const scope = { source: opened, ...pins }
  const row = remember(state, scope, id)
  const after = row.withdrawn ? undefined : (known?.rkey ?? row.rkey ?? row.sent)
  const unlessWithdrawn = (e) => {
    if (!e.withdrawn) throw e
    const reason = block(state, scope, id, e.message)
    store.save(state)
    throw new InputError(reason + ' To share this item again, repeat the command.')
  }
  const same = known && (await published(call, pins, id, record, known))
  const later = !known || Date.parse(record.revision) > Date.parse(known.revision)
  const unclear =
    'This item changed, but its source gives no later time. Use connect and sync, which can record when it was seen.'
  check(same || later, unclear)
  const value = same || record
  const asked = review(call, 'capture', pins, value, id, after)
  const preview = await asked.catch(unlessWithdrawn)
  if (!approval) return { ...preview, context: linked?.excerpt }
  check(approval === preview.approval, 'The item or project changed. Start a fresh review.')
  // The next sync looks up this observation and its link first.
  delete state.known
  const save = () => store.save(state)
  const sent = deliver(call, pins, value, preview, row, after, save)
  return sent.catch(unlessWithdrawn)
}

export async function run([op, ...rest], context) {
  const { call, source, store } = context
  let approval
  if (rest.at(-2) === '--approve') {
    ;[, approval] = rest.splice(-2)
    const reviewed = ['publish', 'offer', 'share', 'connect'].includes(op)
    check(isHash(approval) && reviewed, 'Invalid approval. Review the preview first.')
  }
  const flags = approval ? ['--approve', approval] : []
  const count = rest.length
  if (op === 'publish' && !count) return call(['catalog', 'publish', ...flags], document)
  if (op === 'offer' && count === 1)
    return call(['apps', 'offer', digest, ...flags], offer(await open(source, rest[0])))
  if (op === 'inspect' && count === 3) {
    const [selector, preset, id] = rest
    return { record: await observe(source, await open(source, selector), id, preset) }
  }
  if (op === 'status' && !count) return status(context)
  const commands = {
    connect: count === 2 && (() => connect(rest, approval, context)),
    sync: (!count || (count === 1 && rest[0] === '--full')) && (() => sync(count, context)),
    disconnect: !count && (() => disconnect(context)),
    share:
      (count === 3 || (count === 5 && rest[3] === '--message')) &&
      (() => share(rest, approval, context)),
  }
  check(Object.hasOwn(commands, op) && commands[op], 'Check the arguments with --help.')
  return store.exclusive(commands[op])
}
