// A console on a loopback port, and browsers with their own cookies that open it.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import { createConsole } from '../web/server.mjs'
import { stopWith } from './stop-with.mjs'
import { whole } from './two-lines.mjs'

// An invented project knows only its members. For the owner's page nobody has shared here yet.
export const nobodyShared = (project) => ({
  ...project,
  standing: async () => ({
    members: await project.members(),
    ...{ active: new Set(), removed: new Set(), rows: new Map() },
  }),
})

export async function start(t, config) {
  const app = createConsole(config)
  await stopWith(t, () => app.shutdown())
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  const port = app.server.address().port
  const root = config.origin ?? 'http://127.0.0.1:' + port
  return function browser() {
    let cookie, csrf
    async function visit(path, body, headers = {}) {
      return new Promise((resolve, reject) => {
        const req = request(
          {
            host: '127.0.0.1',
            port,
            path,
            method: body === undefined ? 'GET' : 'POST',
            headers: {
              host: new URL(root).host,
              ...(cookie ? { cookie } : {}),
              ...(body === undefined
                ? {}
                : {
                    origin: root,
                    'content-type': 'application/json',
                    'x-csrf-token': csrf ?? '',
                  }),
              ...headers,
            },
          },
          (res) => {
            if (res.headers['set-cookie'])
              cookie = res.headers['set-cookie'][0].split(';')[0]
            let raw = ''
            res
              .setEncoding('utf8')
              .on('data', (d) => (raw += d))
              .on('end', () => {
                const type = res.headers['content-type'] ?? ''
                const data = type.startsWith('application/json')
                  ? JSON.parse(raw)
                  : type.startsWith('application/x-ndjson')
                    ? whole(raw)
                    : raw
                if (data.csrf) csrf = data.csrf
                resolve({ data, status: res.statusCode, headers: res.headers, raw })
              })
          },
        )
        req.on('error', reject)
        req.end(body === undefined ? undefined : JSON.stringify(body))
      })
    }
    async function ok(path, body) {
      const r = await visit('/api/' + path, body)
      assert.equal(r.status, 200, r.raw)
      return r.data
    }
    return { visit, ok, state: () => ok('state') }
  }
}
