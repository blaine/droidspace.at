// Test servers that stop with their test, also if its time was over before they had started.
// This file also loads their code, which can take half a minute on a busy machine. Import it
// at the top of a test file, so that no test's limit has to cover that.
import './loopback.mjs'
import { TestNetworkNoAppView } from '@atproto/dev-env'
import { stopWith } from './stop-with.mjs'

/**
 * @param {import('node:test').TestContext} t
 * @param {Parameters<typeof TestNetworkNoAppView.create>[0]} [options]
 */
export async function servers(t, options) {
  const net = await TestNetworkNoAppView.create(options)
  await stopWith(t, () => net.close())
  return net
}
