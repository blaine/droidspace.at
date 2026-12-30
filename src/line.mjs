// Only one large read works at a time, and the others wait in line. Each keeps a whole Space
// in memory. In the console, a small one is through before it would have to wait. The bb plugin
// reads the small ones in line too.
import { idle, within } from './turns.mjs'

/**
 * All times in milliseconds.
 * @param {object} options
 * @param {() => Error} options.busy Why a read ends that waited or lasted too long.
 * @param {number} [options.ordinary] A read gets in line after this much work of its own. With 0,
 *   before it begins.
 * @param {number} [options.longest] The longest that it may wait there, all in all.
 * @param {number} [options.whole] The longest that a read may last.
 * @param {number} [options.lapse] A place is for work. Whoever works for less than a quarter
 *   of so long, such as while a server answers slowly, makes room for those who wait.
 */
export function createLine({
  busy,
  ordinary = 500,
  longest = 60000,
  whole = 120000,
  lapse = 1000,
}) {
  /** @type {any} */
  let holder
  let waiting = []
  let watch
  const begin = () => Object.assign(holder, { since: performance.now(), done: 0 })
  function pass() {
    if (!holder && waiting.length) {
      holder = waiting.shift()
      begin()
      holder.enter()
    }
    if (waiting.length)
      watch ??= setInterval(() => {
        if (holder) {
          const held = performance.now() - holder.since
          if (held < lapse) return
          if (holder.done >= held / 4) return begin()
          // With so little to do it holds nobody up, so it goes on without a place at first.
          holder.worked = 0
          holder = undefined
        }
        pass()
      }, lapse / 4).unref()
    else {
      clearInterval(watch)
      watch = undefined
    }
  }
  function leave(read) {
    waiting = waiting.filter((other) => other !== read)
    if (holder === read) {
      holder = undefined
      // A person has one place, so their next read goes behind everybody who waits.
      const theirs = (other) => other.person === read.person
      waiting = [...waiting.filter((o) => !theirs(o)), ...waiting.filter(theirs)]
    }
    pass()
  }
  /**
   * @template T
   * @param {{ person: string, signal?: AbortSignal, check?: () => void, ordinary?: number }} who
   *   `check` throws if they may not go on, and is asked after each wait. `ordinary` is only
   *   for this read.
   * @param {(place: { readonly large: boolean, check: () => void }) => T} work Its result only counts if it
   *   ends first. `large` says that it got in line, and `check` throws if it has ended.
   * @returns {Promise<Awaited<T>>}
   */
  async function run({ person, signal, check, ordinary: free = ordinary }, work) {
    signal?.throwIfAborted()
    const control = new AbortController()
    const end = () => control.abort(busy())
    let [waited, held] = [0, 0]
    let wait
    let waits = 0
    const read = {
      person,
      // All of its work so far, or since it made room, and that since it was last looked at.
      worked: 0,
      done: 0,
      since: 0,
      signal: control.signal,
      held: () => held + (wait ? idle() - wait.idle : 0),
      enter() {
        clearTimeout(wait.timer)
        waited += performance.now() - wait.from
        held += idle() - wait.idle
        wait.resolve()
        wait = undefined
        try {
          check?.()
        } catch (error) {
          control.abort(error)
        }
      },
      pause(spent) {
        // A step takes little more than 10 ms. The rest of it was waiting for servers.
        const work = Math.min(spent, 20)
        read.worked += work
        read.done += work
        if (read.worked < free || holder === read || control.signal.aborted) return
        if (wait) return wait.done
        const { promise: done, resolve } = Promise.withResolvers()
        const timer = setTimeout(end, longest - waited)
        wait = { done, resolve, timer, from: performance.now(), idle: idle() }
        // Whoever made room was there first. But only once, or two of them could take turns
        // forever while the others wait.
        if (waits === 1) waiting.unshift(read)
        else waiting.push(read)
        waits++
        pass()
        return done
      },
    }
    const left = () => control.abort(signal.reason)
    signal?.addEventListener('abort', left, { once: true })
    let settle
    const ended = new Promise((_, reject) => {
      settle = reject
      control.signal.addEventListener('abort', () => {
        reject(control.signal.reason)
        leave(read)
        // Its next step fails.
        wait?.resolve()
        clearTimeout(wait?.timer)
      })
    })
    ended.catch(() => {})
    const timer = setTimeout(end, whole)
    const place = {
      check: () => control.signal.throwIfAborted(),
      get large() {
        return waits > 0
      },
    }
    try {
      const start = async () => {
        if (!free) await read.pause(0)
        place.check()
        return work(place)
      }
      return await Promise.race([within(read, start), ended])
    } finally {
      // The time limits for servers last up to a minute and know this read. As long as nothing
      // settles this promise, they would keep what the read gave in memory, too.
      settle()
      // A connection that stays open knows it for even longer. These two know the opened Space,
      // which remembers its last full read.
      check = work = undefined
      clearTimeout(timer)
      signal?.removeEventListener('abort', left)
      leave(read)
    }
  }
  return {
    run,
    get waiting() {
      return waiting.length
    },
  }
}
