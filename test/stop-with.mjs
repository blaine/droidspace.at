/**
 * Stops something when its test ends. After its limit, a test's function still runs, but its
 * new hooks don't. So then this stops it at once, and the test goes no further.
 * @param {import('node:test').TestContext} t
 * @param {() => any} stop
 */
export async function stopWith(t, stop) {
  if (!t.signal.aborted) return t.after(stop)
  await stop()
  throw Error('The test was over before this had started', { cause: t.signal.reason })
}
