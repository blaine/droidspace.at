// Long work in small steps, so that everybody else in this process gets a turn in between.
import { AsyncLocalStorage } from 'node:async_hooks'

const step = 10
// When this step began, if anybody asked in this round of the event loop.
let since
let turns = Promise.resolve()
const next = () => new Promise((resolve) => setImmediate(resolve))
// Whoever holds a read up between two steps, such as the console's line of large ones.
const reads = new AsyncLocalStorage()
/**
 * @template T
 * @param {{ signal: AbortSignal, pause: (spent: number) => void|Promise<void>, held: () => number }} read
 *   `pause` is asked before each turn, `held` has the idle time that passed in there.
 * @param {() => T} work
 */
export const within = (read, work) => reads.run(read, work)

function begin() {
  const at = (since = performance.now())
  // Whatever waits for something else in between, such as a server, has given way.
  setImmediate(() => {
    if (since === at) since = undefined
  })
}

/** Has this step lasted long enough? This is cheap enough to ask for each record. */
export function due() {
  if (since === undefined) begin()
  return performance.now() - since > step
}
/** One after the other, so several at once don't hold the others up any longer than one. */
export async function turn() {
  const read = reads.getStore()
  await read?.pause(since === undefined ? 0 : performance.now() - since)
  read?.signal.throwIfAborted()
  await (turns = turns.then(next).then(begin))
  read?.signal.throwIfAborted()
}

/**
 * For several who work on one thing at the same time. They all pause and go on together, so
 * they stay as far along as each other. Who is left out of a read that is too large depends
 * on that. Whoever gets a promise waits for it.
 */
export function pace() {
  let giving
  const over = () => (giving = undefined)
  return () => {
    if (!giving && due()) giving = turn().finally(over)
    return giving
  }
}
/**
 * Work that says between its steps that somebody else could have a turn, all at once.
 * @template T
 * @param {Generator<undefined, T>} steps
 */
export function atOnce(steps) {
  for (;;) {
    const { done, value } = steps.next()
    if (done) return value
  }
}
/**
 * The same, and everybody else gets a turn in between.
 * @template T
 * @param {Generator<undefined, T>} steps
 */
export async function inTurns(steps) {
  for (;;) {
    const { done, value } = steps.next()
    if (done) return value
    if (due()) await turn()
  }
}

/** How long this process had nothing to do, so far. Where nobody counts that, all time is. */
export function idle() {
  const { idle, active } = performance.eventLoopUtilization()
  return idle || active ? idle : performance.now()
}
/**
 * A time limit for servers. It counts only while this process has nothing to do and nobody
 * holds the read up. Otherwise a server would seem not to answer because we didn't listen.
 * A read with an end of its own may take until then, and anything else four times as long.
 */
export function allow(ms) {
  const read = reads.getStore()
  const limit = new AbortController()
  const latest = read ? Infinity : performance.now() + 4 * ms
  const free = () => idle() - (read?.held() ?? 0)
  function wait(ms) {
    const [from, before] = [performance.now(), free()]
    const timer = AbortSignal.timeout(ms)
    const ended = () => {
      const lost = performance.now() - from - (free() - before)
      const left = Math.min(lost, latest - performance.now())
      if (left > 5) wait(Math.ceil(left))
      else limit.abort(timer.reason)
    }
    timer.addEventListener('abort', ended, { once: true })
  }
  wait(ms)
  return read ? AbortSignal.any([limit.signal, read.signal]) : limit.signal
}
