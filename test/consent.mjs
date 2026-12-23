// Only for a synthetic account on an ephemeral loopback PDS.
import { request } from 'node:http'
import assert from 'node:assert/strict'
export async function consent(url, identifier, password, scope) {
  const jar = new Map()
  async function visit(target, body) {
    assert.equal(target.origin, url.origin)
    assert(['127.0.0.1', 'localhost'].includes(target.hostname))
    return new Promise((resolve, reject) => {
      const req = request(
        target,
        {
          method: body ? 'POST' : 'GET',
          headers: body
            ? {
                origin: url.origin,
                referer: url.href,
                'content-type': 'application/json',
                'x-csrf-token': jar.get('csrf-token') ?? '',
                cookie: Array.from(jar, ([k, v]) => k + '=' + v).join('; '),
                'sec-fetch-mode': 'same-origin',
                'sec-fetch-site': 'same-origin',
              }
            : {
                accept: 'text/html',
                'sec-fetch-mode': 'navigate',
                'sec-fetch-dest': 'document',
                'sec-fetch-site': 'none',
              },
        },
        (res) => {
          for (const c of res.headers['set-cookie'] ?? []) {
            const pair = c.split(';')[0],
              i = pair.indexOf('=')
            jar.set(pair.slice(0, i), pair.slice(i + 1))
          }
          let data = ''
          res
            .setEncoding('utf8')
            .on('data', (chunk) => {
              data += chunk
            })
            .on('end', () => {
              if (res.statusCode !== 200)
                reject(Error(target.pathname + ' ' + res.statusCode))
              else resolve(data)
            })
            .on('error', reject)
        },
      )
      req.on('error', reject).end(JSON.stringify(body))
    })
  }
  await visit(url)
  async function submit(path, body) {
    return JSON.parse(
      await visit(new URL('/@atproto/oauth-provider/~api/' + path, url), body),
    )
  }
  const { account } = await submit('sign-in', {
    identifier,
    password,
    locale: 'en',
    remember: true,
  })
  return new URL((await submit('consent', { did: account.did, scope })).url)
}
