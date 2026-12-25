import { readFile } from 'node:fs/promises'
import { integrations } from './integrations.mjs'
import { once } from 'node:events'
import { createOAuth } from './oauth.mjs'
import { createConsole } from './server.mjs'

async function start() {
  const args = process.argv.slice(2)
  const demo = args[0] === '--demo'
  if (args.length !== Number(demo)) throw Error('Use npm run web or npm run web:demo')
  const port = Number(process.env.DROIDSPACE_PORT ?? (demo ? 0 : 3476))
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw Error('Invalid DROIDSPACE_PORT')
  const origin = demo ? undefined : process.env.DROIDSPACE_ORIGIN
  const mode = demo ? 'restricted' : (process.env.DROIDSPACE_DISCOVERY ?? 'restricted')
  if (!['restricted', 'federated'].includes(mode)) throw Error('Invalid discovery mode')
  const federated = mode === 'federated'
  const services = demo
    ? []
    : (process.env.DROIDSPACE_PDS ?? '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
  if (!demo && (!origin || (!federated && !services.length)))
    throw Error(
      'Set DROIDSPACE_ORIGIN and DROIDSPACE_PDS. See web/README.md or use npm run web:demo.',
    )
  const net = demo ? await (await import('../test/network.mjs')).network() : null
  const oauth = demo ? null : createOAuth(origin)
  const recent =
    !demo && process.env.DROIDSPACE_DIRECTORY
      ? (await import('./directory.mjs')).directory(process.env.DROIDSPACE_DIRECTORY)
      : undefined
  let app
  try {
    const hub = demo
      ? await (await import('../scripts/demo-integrations.mjs')).sampleSources(net)
      : process.env.DROIDSPACE_INTEGRATIONS
        ? integrations(
            JSON.parse(await readFile(process.env.DROIDSPACE_INTEGRATIONS, 'utf8')),
          )
        : undefined
    app = createConsole({
      origin,
      oauth,
      services,
      federated,
      demo: net,
      recent,
      integrations: hub,
    })
    app.server.listen(port, '127.0.0.1')
    await once(app.server, 'listening')
    const local = 'http://127.0.0.1:' + app.server.address().port
    console.log(
      demo
        ? 'Disposable demo at ' + local + ' · Press Ctrl+C to delete the project.'
        : 'Forward ' + origin + ' to ' + local + ' with the original Host header.',
    )
    await new Promise((resolve) => {
      process.once('SIGTERM', resolve)
      process.once('SIGINT', resolve)
    })
  } finally {
    await app?.shutdown()
    recent?.close()
    await oauth?.close()
    await net?.close()
  }
}
start().catch((error) => {
  console.error(
    error.code === 'EADDRINUSE'
      ? 'Port in use. Set DROIDSPACE_PORT.'
      : 'Could not start the console. Check the configuration in docs/federation.md.',
  )
  process.exitCode = 1
})
