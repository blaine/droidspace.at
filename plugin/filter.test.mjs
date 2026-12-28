import test from 'node:test'
import assert from 'node:assert/strict'
import { checkedText } from './excerpt.ts'
import { findings } from '../src/filter.mjs'
import { applyPolicy } from './filter.ts'
import { defaultPolicy, filterKinds, readPolicy } from './filter-policy.ts'
import { secretRules } from '../src/secret-rules.mjs'

// Every secret here is fake and assembled at runtime, so neither this file
// nor its history contains a string that a push scanner would recognise.
const sets = {
  hex: '0123456789abcdef',
  lower: 'abcdefghijklmnopqrstuvwxyz0123456789',
  letters: 'abcdefghijklmnopqrstuvwxyz',
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567',
  mixed: 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
  digits: '1234567890',
  age: 'QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L',
}
// The most serious category found, whatever the section's settings.
const filterReason = (text) => {
  const found = findings(text)
  return filterKinds.find((kind) => found.some((f) => f.kind === kind))
}
let seed = 7
function fake(kind, length) {
  let out = ''
  while (out.length < length) {
    seed = (seed * 48271) % 2147483647
    out += sets[kind][seed % sets[kind].length]
  }
  return out
}
const hex = (n) => fake('hex', n)
const lower = (n) => fake('lower', n)
const mixed = (n) => fake('mixed', n)
const upper = (n) => fake('upper', n)
const digits = (n) => fake('digits', n)
const uuid = () => [8, 4, 4, 4, 12].map(hex).join('-')
const join = (...parts) => parts.join('')

// One sample per rule id. Adding a rule without a sample fails the test.
const samples = {
  '1password-secret-key': join(
    ...['A3-', upper(6), '-', upper(11), '-', upper(5), '-', upper(5), '-', upper(5)],
  ),
  '1password-service-account-token': join('ops_', 'eyJ', mixed(260)),
  'adobe-client-secret': join('p8e', '-', lower(32)),
  'age-secret-key': join('AGE-SECRET', '-KEY-1', fake('age', 58)),
  'airtable-personnal-access-token': join('pat', mixed(14), '.', hex(64)),
  'alibaba-access-key-id': join('LT', 'AI', lower(20)),
  'artifactory-api-key': join('AK', 'Cp', mixed(69)),
  'artifactory-reference-token': join('cm', 'Vmd', mixed(59)),
  'authress-service-client-access-key': join(
    ...['authress_', lower(10), '.', lower(5), '.acc-', lower(12), '.', lower(40)],
  ),
  'aws-access-token': join('AS', 'IA', upper(16)),
  'aws-amazon-bedrock-api-key-long-lived': join('AB', 'SK', mixed(120)),
  'aws-amazon-bedrock-api-key-short-lived': join(
    'bedrock-api-key-',
    Buffer.from('bedrock.amazonaws.com').toString('base64'),
    mixed(20),
  ),
  'azure-ad-client-secret': join(mixed(3), '8', 'Q~', mixed(34)),
  'clickhouse-cloud-api-secret-key': join('4b', '1d', mixed(38)),
  'clojars-api-token': join('CLO', 'JARS_', lower(60)),
  'cloudflare-origin-ca-key': join('v1', '.0-', hex(24), '-', hex(146)),
  'databricks-api-token': join('da', 'pi', hex(32)),
  'digitalocean-token': join('dop', '_v1_', hex(64)),
  'doppler-api-token': join('dp', '.pt.', lower(43)),
  'duffel-api-token': join('duffel', '_live_', lower(43)),
  'dynatrace-api-token': join('dt0', 'c01.', lower(24), '.', lower(64)),
  'easypost-api-token': join('EZ', 'AK', lower(54)),
  'facebook-access-token': join(digits(15), '|', lower(30)),
  'facebook-page-access-token': join('EA', 'AC', lower(110)),
  'flutterwave-key': join('FLW', 'SECK_TEST-', hex(12)),
  'flyio-access-token': join('fo', '1_', mixed(43)),
  'frameio-api-token': join('fio', '-u-', lower(64)),
  'gcp-api-key': join('AI', 'za', mixed(35)),
  'github-fine-grained-pat': join('github', '_pat_', mixed(82)),
  'github-token': join('gh', 's_', mixed(36)),
  'gitlab-token': join('gl', 'pat-', mixed(20)),
  'gitlab-rrt': join('GR13', '48941', mixed(20)),
  'gitlab-session-cookie': join('_gitlab', '_session=', lower(32)),
  'grafana-cloud-api-token': join('gl', 'c_', mixed(40)),
  'grafana-service-account-token': join('gl', 'sa_', mixed(32), '_', hex(8)),
  'harness-api-key': join('pat', '.', mixed(22), '.', mixed(24), '.', mixed(20)),
  'hashicorp-tf-api-token': join(lower(14), '.atlas', 'v1.', lower(64)),
  'heroku-api-key-v2': join('HRKU', '-AA', mixed(58)),
  'huggingface-access-token': join('hf', '_', fake('letters', 34)),
  'infracost-api-token': join('ico', '-', mixed(32)),
  'intra42-client-secret': join('s-s4t2', 'ud-', hex(64)),
  jwt: join('ey', 'J', mixed(20), '.ey', 'J', mixed(40), '.', mixed(43)),
  'jwt-base64': join('ZX', 'lK', 'aGJHY2lPaU', mixed(60)),
  'linear-api-key': join('lin', '_api_', lower(40)),
  'mailchimp-api-key': join(hex(32), '-us', '12'),
  'mapbox-api-token': join('sk', '.eyJ', mixed(57), '.', mixed(22)),
  'maxmind-license-key': join(mixed(6), '_', mixed(29), '_mmk'),
  'microsoft-teams-webhook': join(
    ...['https://team.webhook', '.office.com/webhookb2/', uuid(), '@', uuid()],
    ...['/IncomingWebhook/', hex(32), '/', uuid()],
  ),
  'new-relic-key': join('NR', 'AK-', upper(27)),
  'notion-api-token': join('nt', 'n_', digits(11), mixed(35)),
  'npm-access-token': join('np', 'm_', mixed(36)),
  'octopus-deploy-api-key': join('AP', 'I-', upper(26)),
  'openai-api-key': join('sk', '-proj-', mixed(74), 'T3Blbk', 'FJ', mixed(74)),
  'anthropic-api-key': join('sk', '-ant-api03-', mixed(93), 'AA'),
  'openshift-user-token': join('sha', '256~', mixed(43)),
  'perplexity-api-key': join('pp', 'lx-', mixed(48)),
  'planetscale-token': join('pscale', '_pw_', mixed(43)),
  'postman-api-token': join('PM', 'AK-', hex(24), '-', hex(34)),
  'prefect-api-token': join('pn', 'u_', mixed(36)),
  'pulumi-api-token': join('pu', 'l-', hex(40)),
  'pypi-upload-token': join('py', 'pi-AgEIcHlwaS5vcmc', mixed(70)),
  'readme-api-token': join('rd', 'me_', lower(70)),
  'rubygems-api-token': join('ruby', 'gems_', hex(48)),
  'scalingo-api-token': join('tk', '-us-', mixed(48)),
  'sendgrid-api-token': join('S', 'G.', mixed(22), '.', mixed(43)),
  'sendinblue-api-token': join('xkey', 'sib-', hex(64), '-', lower(16)),
  'sentry-token': join('sntry', 'u_', hex(64)),
  'settlemint-access-token': join('sm', '_pat_', mixed(16)),
  'shippo-api-token': join('shippo', '_live_', hex(40)),
  'shopify-token': join('shp', 'at_', hex(32)),
  'slack-app-token': join('xa', 'pp-1-', upper(11), '-', digits(13), '-', hex(40)),
  'slack-token': join('xo', 'xb-', digits(12), '-', digits(12), '-', mixed(24)),
  'slack-webhook-url': join(
    ...['https://hooks.slack', '.com/services/T', upper(8), '/B', upper(8), '/', mixed(24)],
  ),
  'sourcegraph-access-token': join('sg', 'p_', hex(40)),
  'square-access-token': join('sq0', 'atp-', mixed(22)),
  'stripe-access-token': join('sk', '_live_', mixed(24)),
  'telegram-bot-api-token': join(digits(10), ':A', 'A', mixed(33)),
  'twilio-api-key': join('S', 'K', hex(32)),
  'typeform-api-token': join('tf', 'p_', lower(59)),
  'vault-token': join('hv', 's.', mixed(95)),
  'yandex-api-key': join('AQ', 'VN', mixed(36)),
  // Formats added for Droidspace, absent from the Gitleaks release.
  'private-key-header': join('-----BEGIN ', 'OPENSSH PRIVATE', ' KEY-----'),
  'atproto-app-password': join('ab2d', '-efgh', '-ij5l', '-mnop'),
  'known-prefix': join('sk', '-or-v1-', hex(12)),
  'atlassian-token': join('ATA', 'TT3', mixed(60)),
  'discord-webhook': join(
    ...['https://discord', '.com/api/webhooks/', digits(18), '/', mixed(68)],
  ),
  'docker-pat': join('dckr', '_pat_', mixed(27)),
  'figma-pat': join('fig', 'd_', mixed(40)),
  'google-oauth': join('GOC', 'SPX-', mixed(28)),
  'groq-api-key': join('gs', 'k_', mixed(52)),
  'langsmith-api-key': join('lsv2', '_pt_', hex(32), '_', hex(10)),
  'posthog-personal-key': join('ph', 'x_', mixed(43)),
  'replicate-api-token': join('r', '8_', mixed(37)),
  'stripe-webhook-secret': join('wh', 'sec_', mixed(32)),
  'supabase-key': join('sb', 'p_', hex(40)),
  'tailscale-key': join('ts', 'key-auth-', mixed(12), '-', mixed(24)),
  'xai-api-key': join('xa', 'i-', mixed(80)),
}

test('every secret format matches a fake value, in prose and in code', () => {
  assert.deepEqual(secretRules.map(([id]) => id).sort(), Object.keys(samples).sort())
  for (const [id, pattern] of secretRules) assert.match(samples[id], pattern, id)
  for (const [id, value] of Object.entries(samples))
    for (const text of [
      value,
      `Use ${value}, then retry.`,
      `(${value})`,
      `x = "${value}"\n`,
    ])
      assert.equal(filterReason(text), 'secret', id)
})

const ordinary = {
  'relative paths': [
    'I changed src/app.ts to fix it.',
    'Fixed the bug in `src/auth/login.ts:42`.',
    'See ../lib/util.mjs and ./scripts/build.sh.',
    "import { a } from '../src/client.mjs'",
    "import B from '@/components/button'",
    'Edited [login.ts](src/auth/login.ts#L42-L51) and **docs/guide.md**.',
    'The glob is src/**/*.test.ts and !dist/',
    'Edit src\\app\\main.cs',
    'node_modules/.bin/tsc, packages/home/index.ts and pkg/etc/x.ts',
  ],
  packages: [
    'Install @atproto/lex-space',
    'npm install @types/node@24.1.0 lodash/fp',
    'go get github.com/spf13/cobra',
    'docker pull ghcr.io/team/app:1.2.3',
    'actions/checkout@v4',
  ],
  'slashed words and numbers': [
    'CI/CD is green',
    'client/server',
    'Due 12/22/2026',
    'on 2026/12/22, 3/4 of 24/7 w/o TCP/IP and/or I/O',
    'About ~5/day at 10MB/s, n/a',
  ],
  links: [
    'https://atproto.com/specs/space',
    'https://gitlab.com/a/b/-/merge_requests/3',
    'See [docs](https://nodejs.org/api/fs.html#fspromisesreadfilepath-options).',
    'https://example.com/search?q=a/b&page=2&sort=asc',
    'https://github.com/team/project/issues?q=is%3Aopen&state=open',
    `https://github.com/team/project/pull/4/files#diff-${hex(64)}`,
    'https://github.com/home/example/tree/main/etc/nginx',
    'http://localhost:3000/settings and http://127.0.0.1:8080',
    'git@github.com:team/project.git, ssh://git@github.com/team/project.git',
    'https://example.com/callback?code=<code>&token=$TOKEN',
    'postgres://user:${DB_PASSWORD}@db.example.com/app',
    'at://did:web:team.example/at.droidspace.project.thread/abc',
  ],
  'words that name secrets without giving one': [
    'Count each token: we have 40.',
    'The token count is 4096 and max_tokens=4096.',
    'max_tokens: 128000, tokenizer: cl100k_base',
    'The password is required. The password is hashed with sha256.',
    'The password is wrong, so the token is rejected.',
    'Password reset works. Token refresh works.',
    'Use a bearer token. Send it as Authorization: Bearer <token>.',
    'Bearer tokens expire. Basic authentication is off.',
    'password: string\ntoken?: string\nsecret: string | null',
    'const token = await getToken()',
    join('const password', ' = req.body.password;'),
    'login(token=access_token, password=password)',
    'if (token === expected) return',
    'password: z.string().min(8)',
    join('apiKey', ': process.env.API_KEY'),
    'API_KEY=$API_KEY\nTOKEN=<your token>\nSECRET=your-secret-here',
    '`Authorization: Bearer ${token}`',
    'headers: { Authorization: `Bearer ${accessToken}` }',
    '{ "password": "Password must have 8 characters" }',
    'secret: ${{ secrets.NPM_TOKEN }}',
    'token: sha256, algorithm: HS256',
    'cookie: session',
    'Pass: 42, fail: 0. Pass: 10ms',
    'The input type for password is "text".',
    'password for this is optional, the token for it is new',
    'secrets: inherit, credentials: "include"',
    'token expires in 3600s, issued at 10:42',
    'The secret is stored in src/config/prod1.yaml.',
    'Set `password` in the form. Password: ********',
    '| token | count |\n| --- | --- |\n| input | 12 |',
  ],
  code: [
    '```html\n<div class="a"><br/></div>\n```',
    '```js\n// comment\n/* block */\nconst r = /ab+c/gi\nconst n = a / b\n```',
    'curl -s https://example.com/health | jq . > /dev/null 2>&1',
    '#!/usr/bin/env node',
    '#!/bin/bash',
    'GET /api/users returns 200, `POST /v1/items` returns 201.',
    "app.get('/users/:id', handler)",
    'Call /api/health or /xrpc/at.example.get.',
    'const p = `${root}/bin/tool` + "$dir"/file',
    "sed 's/foo/bar/g' notes.txt",
    'const re = "\\\\d+\\\\.\\\\d+"',
    'assert.match(body(), /Current readers/)',
    'assert.doesNotMatch(text, /did:|garden|Personal text/i)',
    'return !/did:/i.test(value)',
    "code.replace(/from ['\"]zod['\"]/g, 'x')",
    "const url = origin + '/callback'",
    'node /path/to/droidspace.mjs and /absolute/path/to/node',
    'volumes: ["./data:/data"]',
    `Commit ${hex(40)} fixes it, sha256:${hex(64)}.`,
    `integrity sha512-${mixed(86)}==`,
    `id ${uuid()}`,
  ],
  replies: [
    [
      'I found the cause. `reconnect()` in `src/sync/client.ts:118` dropped the cursor when the socket closed, so the next poll started from the token it saved on login.',
      '',
      '**Changes**',
      '- `src/sync/client.ts`: keep the cursor across reconnects',
      '- `test/sync/reconnect.test.ts`: cover a lost notification',
      '- `package.json`: bump `@atproto/api` to 0.18.2',
      '',
      '```diff',
      '--- a/src/sync/client.ts',
      '+++ b/src/sync/client.ts',
      '@@ -115,7 +115,7 @@',
      '-  this.cursor = undefined',
      '+  this.cursor = previous ?? this.cursor',
      '```',
      '',
      'Ran `npm test -- test/sync` (42/42 pass) and `npx tsc --noEmit`. CI/CD is green: https://github.com/team/project/actions/runs/123456789.',
    ].join('\n'),
    [
      'The login failure came from `auth/session.ts`. The token is refreshed after 15 min, but the cookie keeps its old expiry.',
      '',
      '```ts',
      'export async function refresh(token: string, secret: Uint8Array) {',
      "  const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'] })",
      '  return sign({ ...payload, exp: now() + 900 })',
      '}',
      '```',
      'Next: add `SESSION_SECRET=` to `.env.example`, then deploy to staging/production.',
    ].join('\n'),
  ],
}

test('ordinary coding talk is shared unchanged', () => {
  for (const [group, texts] of Object.entries(ordinary))
    for (const text of texts) {
      assert.equal(filterReason(text), undefined, group + ': ' + text)
      assert.equal(checkedText(text), text)
    }
})

test('secrets given by name, header or link are caught', () => {
  const word = join('hunt', 'er2')
  const value = mixed(24) + '42'
  for (const text of [
    `my password is ${word}`,
    `The password is now "${word}".`,
    `password: ${word}`,
    `**Password:** \`${word}\``,
    `Password:\n${word}`,
    `| password | ${word} |`,
    'the passphrase is swordfish.',
    'password: swordfish',
    "password = 'correct-horse'",
    `Log in with password ${word} please`,
    `mysql --password ${word}`,
    `password for admin is ${word}`,
    `password for the admin user is ${word}`,
    `password\n${word}`,
    `pw: ${word}, pass: ${word}`,
    `Token \`${value}\``,
    `npm config set //registry.npmjs.org/:_authToken ${value}`,
    'passcode: 483920',
    'API_KEY=example',
    'token=test',
    'export DB_PASSWORD=letmein',
    `"client_secret": "${value}"`,
    `token: ${value}`,
    `The access token is ${value}`,
    `api key: ${value}`,
    `AWS_SECRET_ACCESS_KEY=${mixed(40)}`,
    `Cookie: session=${value}`,
    `Authorization: Bearer ${value}`,
    `Authorization: Basic ${mixed(18)}Q==`,
    'Bearer abc',
    `curl -u admin:${word} https://example.com`,
    join('https://me', ':', word, '@example.com/x'),
    `postgres://app:${word}@db.example.com/app`,
    `https://example.com/cb?code=${lower(12)}`,
    `https://example.com/cb?x=1&access_token=${value}`,
    `https://example.com/cb#id_token=${value}`,
    `https://bucket.s3.amazonaws.com/a?X-Amz-Signature=${hex(64)}`,
    `https://files.example.com/a?sv=2024&sig=${value}`,
    `https://droidspace.example/#bb=${hex(64)}`,
  ])
    assert.equal(filterReason(text), 'secret', text)
})

test('machine paths are caught, wherever they sit in the text', () => {
  for (const text of [
    '/Users/example/file',
    '/home/example',
    'cd /home/example/project && ls',
    '`/home/example/a.ts:12`',
    '**/home/example/a.ts**',
    '<code>/home/example/a</code>',
    '[a](/home/example/a.ts)',
    '--config=/home/example/x',
    'PATH=/usr/local/bin:/home/example/bin',
    'log>/var/log/app.log',
    'Look in /etc/nginx.',
    '/srv/customer',
    '/read/write',
    'match(/read/write)',
    "root + '/home/example/x'",
    '/path/to/../../home/example',
    '//home/example/x',
    '~/private',
    '~\\private',
    '~example/x',
    '$HOME/.config and ${HOME}/x',
    '%USERPROFILE%\\x',
    'C:\\Users\\example',
    '"C:\\\\Users\\\\example"',
    'D:/work/x',
    '\\\\server\\share\\file',
    '//server/share',
    'file:///tmp/a',
    'FILE://server/x',
    'vscode://file/home/example/a.ts',
    'https://example.com/?open=%2Fhome%2Fexample%2Fa',
    'https://github.com/team/project and /home/example/key',
    'https://github.com/team/project,/home/example/key',
  ])
    assert.equal(filterReason(text), 'local-path', text)
})

test('internal links, IP addresses and emails are caught, loopback and public links are not', () => {
  for (const host of [
    '192.168.1.5:3000',
    '10.0.0.8',
    '172.20.1.1',
    '100.101.102.103',
    '169.254.169.254',
    '[fd00::1]',
    'wiki.corp',
    'git.internal',
    'printer.local',
    'nas.lan:5000',
    'box.tailnet.ts.net',
    'jenkins',
    '8.8.8.8',
  ])
    assert.equal(filterReason(`See http://${host}/x.`), 'private-address', host)
  for (const host of ['localhost', '127.0.0.1:8080', '[::1]:80', 'internal.example.com'])
    assert.equal(filterReason(`See http://${host}/x.`), undefined, host)
  for (const text of [
    'Ping 192.168.1.5 first',
    'listen 10.1.2.3:8080',
    'at 2001:db8:1::42 now',
    'mail sam@acme.io, please',
    'ssh deploy@db.acme.io',
    'resolve db1.prod.internal',
  ])
    assert.equal(filterReason(text), 'private-address', text)
  for (const text of [
    'bind 0.0.0.0 or 127.0.0.1',
    'at 10:42:33, a::b, 1.2.3 and v1.2.3.4',
    'icon@2x.png, you@example.com, git@github.com:team/x.git',
    'copy .env.local',
  ])
    assert.equal(filterReason(text), undefined, text)
})

test('a secret outranks a path as the reported reason', () => {
  assert.equal(filterReason(`/home/example/x password=${join('hunt', 'er2')}`), 'secret')
})

// The work that this thread did, in milliseconds. Unlike a clock, it stands still while a
// busy machine runs something else.
const worked = () => {
  const { user, system } = process.threadCpuUsage()
  return (user + system) / 1000
}
function quickly(limit, name, work) {
  const start = worked()
  work()
  const ms = worked() - start
  assert.ok(ms < limit, JSON.stringify(name) + ' took ' + Math.round(ms) + ' ms')
}

test('a slow pattern fails these limits', () => {
  // Every start tries every way to split the rest. The rules of the filter must not.
  const slow = () => /a*a*b/.test('a'.repeat(2000))
  assert.throws(() => quickly(1500, 'a', slow), /"a" took \d+ ms/)
})

test('16 KB of adversarial input is checked quickly', () => {
  const size = 16384
  const units = [
    ...['a', 'A', '1', ' ', '\n', '/', '\\', '~', '.', '-', '_', ':', '@', '=', '"', '`'],
    ...['%', 'eyJ', 'eyJ-', 'eyJa.', 'password', 'password ', 'password:', 'password is '],
    ...['token=', 'secret_', 'https://', 'https://a:', 'https://a@', 'https://a?token&'],
    ...['://a:', 'http://a.', 'curl -u ', 'curl ', '/home', '/a', '"/', '\\\\ab', '~a'],
    ...['Bearer ', '-----BEGIN ', 'xapp-1-A-', 'glpat-', 'pat.', 'a1_', '1|', '1:A'],
    ...['ops_', 'ZXlK', 's.', 'xoxe', 'a/', 'C:', '%2F', 'sk-'],
  ]
  for (const unit of units) {
    const text = unit.repeat(Math.ceil(size / unit.length)).slice(0, size)
    quickly(500, unit, () => filterReason(text))
  }
})

test('account app passwords are blocked, kebab-case and UUIDs are not', () => {
  // The shape used by Bluesky and other AT Protocol account servers.
  const plain = join('abcd', '-efgh', '-ijkl', '-mnop')
  const numbered = join('ab2d', '-efgh', '-ij5l', '-mnop')
  for (const text of [
    numbered,
    `Sign in with ${numbered}.`,
    `app password: ${plain}`,
    `The app password for the test account is \`${plain}\` ok`,
    `App-password\n${plain}`,
  ])
    assert.equal(filterReason(text), 'secret', text)
  for (const text of [
    'Use the read-only-mode-test fixture.',
    'Rename it to next-step-from-here',
    'uuid 7f1c2b9e-3d4a-4a6b-9f00-1a2b3c4d5e6f',
    'See docs/make-sure-that-this-works.md',
    'Due 2026-12-22-2026',
  ])
    assert.equal(filterReason(text), undefined, text)
})

const strict = { secret: 'redact', 'local-path': 'redact', 'private-address': 'redact' }
const redact = (text, policy = strict) => applyPolicy([text], policy).texts[0]

test('by default secrets are removed and everything else is shared', () => {
  const word = join('hunt', 'er2')
  const text = `In /home/example/x on 10.0.0.8 the password is ${word}. Mail sam@acme.io.`
  assert.deepEqual(applyPolicy([text], defaultPolicy), {
    texts: [text.replace(word, '[secret removed]')],
    removed: ['secret'],
  })
  assert.deepEqual(applyPolicy(['a', 'b'], defaultPolicy), {
    texts: ['a', 'b'],
    removed: [],
  })
})

test('each category follows its own setting', () => {
  const text = 'See /home/example/x and sam@acme.io.'
  const shared = { ...strict, 'local-path': 'share', 'private-address': 'share' }
  assert.equal(redact(text), 'See [path removed] and [address removed].')
  assert.equal(redact(text, shared), text)
  assert.equal(
    redact(text, { ...shared, 'private-address': 'redact' }),
    'See /home/example/x and [address removed].',
  )
  for (const kind of filterKinds)
    assert.throws(
      () =>
        applyPolicy(['fine', text + ' password=hunter2'], { ...shared, [kind]: 'skip' }),
      { reason: kind },
    )
})

test('missing settings use the default and unknown ones skip', () => {
  assert.deepEqual(readPolicy(undefined), defaultPolicy)
  assert.deepEqual(readPolicy({ 'local-path': 'redact' }), {
    ...defaultPolicy,
    'local-path': 'redact',
  })
  assert.equal(readPolicy({ secret: 'share' }).secret, 'skip')
  assert.equal(readPolicy({ 'private-address': 'later-mode' })['private-address'], 'skip')
})

test('redaction removes the whole secret, not only the part a rule matched', () => {
  for (const [id, value] of Object.entries(samples))
    for (const [before, after] of [
      ['Use ', ', then retry.'],
      ['key="', '"'],
      ['(', ')\nnext line'],
    ]) {
      const result = redact(before + value + after)
      assert.match(result, /\[secret removed\]/, id)
      for (let i = 0; i + 8 <= value.length; i += 4)
        assert.ok(!result.includes(value.slice(i, i + 8)), id + ': ' + result)
      if (after.includes('next')) assert.ok(result.endsWith('next line'), id)
    }
})

test('redaction keeps the text around a secret', () => {
  const word = join('hunt', 'er2')
  const value = mixed(24) + '42'
  for (const [text, expected] of [
    [`{"password":"${word}","user":"sam"}`, '{"password":"[secret removed]","user":"sam"}'],
    [`password: "${word} and more" ok`, 'password: "[secret removed]" ok'],
    [`password: ${word}"x9!, ok`, 'password: [secret removed], ok'],
    [`Run \`TOKEN=${value} npm test\` now`, 'Run `TOKEN=[secret removed] npm test` now'],
    [`Authorization: Bearer ${value}.`, 'Authorization: Bearer [secret removed].'],
    [
      `curl -u me:${word} https://a.example`,
      'curl -u me:[secret removed] https://a.example',
    ],
    [join('See https://me', ':', word, '@a.example/x?y=1 now'), 'See [secret removed] now'],
    [`[link](https://a.example/?token=${value})`, '[link]([secret removed])'],
  ])
    assert.equal(redact(text), expected)
})

test('a private key is removed to its end, or to the end of the text', () => {
  const head = join('-----BEGIN RSA PRIVATE', ' KEY-----')
  const tail = join('-----END RSA PRIVATE', ' KEY-----')
  const body = [mixed(64), mixed(64), mixed(30)].join('\n')
  assert.equal(redact(`a\n${head}\n${body}\n${tail}\nb`), 'a\n[secret removed]\nb')
  assert.equal(redact(`a\n${head}\n${body}\ncut off`), 'a\n[secret removed]')
  assert.equal(
    redact(`The ${head} line is checked.`),
    'The [secret removed] line is checked.',
  )
})

test('a secret found once is removed everywhere in the exchange', () => {
  const word = join('hunt', 'er2')
  assert.deepEqual(
    applyPolicy([`My password is ${word}`, `Signed in with ${word}!`], defaultPolicy).texts,
    ['My password is [secret removed]', 'Signed in with [secret removed]!'],
  )
})

test('a filler value does not hide a real one of the same format', () => {
  const real = join('AI', 'za', mixed(35))
  const filler = join('AI', 'za', 'x'.repeat(35))
  assert.equal(redact(`${filler} then ${real}`), `${filler} then [secret removed]`)
})

test('paths are removed whole, with the text around them kept', () => {
  for (const [text, expected] of [
    ['Edit `/home/example/my app/a.ts:42`, then', 'Edit `[path removed]`, then'],
    ['cd ~/work/x && ls /srv/a.', 'cd [path removed] && ls [path removed].'],
    ['C:\\Users\\Sam Lee\\x.txt is open', '[path removed] is open'],
    ['See file:///home/example/a and src/app.ts', 'See [path removed] and src/app.ts'],
    ['PATH=/usr/bin:/home/example/bin', 'PATH=[path removed]'],
  ])
    assert.equal(redact(text), expected)
})

// Names that every reader may know. After "token", they used to count as secrets.
const publicNames = {
  citation: () => 'dsc1_' + hex(64),
  account: () => 'did:plc:' + base32(24),
  revision: () => 'bafyrei' + base32(52),
  record: () => 'review_' + hex(64),
  turn: () => 'group_' + hex(32) + ':' + digits(16) + ':q',
  advisory: () => 'GHSA-c4rq-9mfp-2vwx',
  'the example key of AWS': () => join('AKIA', 'IOSFODNN7', 'EXAMPLE'),
}
const base32 = (n) => 'abcdefghijklmnopqrstuvwxyz234567'.repeat(2).slice(3, 3 + n)

test('public names are shared unchanged, and hide no secret beside them', () => {
  for (const [what, make] of Object.entries(publicNames)) {
    const name = make()
    for (const text of [
      name,
      'See ' + name + '.',
      'token: ' + name,
      'the secret is ' + name + ', as before',
      'https://example.org/r?key=' + name,
    ]) {
      assert.equal(redact(text), text, what)
      assert.equal(checkedText(text), text, what)
    }
    const real = join('ghp', '_', mixed(36))
    assert.equal(redact(name + ' ' + real), name + ' [secret removed]', what)
    // Only the whole name. A value that starts like one can be anything.
    const longer = 'token: ' + name + mixed(12)
    assert.notEqual(redact(longer), longer, what)
  }
  // The secret keeps its own words, or it would stay where it is repeated.
  const value = publicNames.citation() + '/' + mixed(12)
  assert.doesNotMatch(redact('token: ' + value + '\nand again ' + value), /dsc1_/)
})

test('redacted text passes the same check again', () => {
  const texts = [
    ...Object.values(samples),
    `password: ${join('hunt', 'er2')}`,
    '/home/example/x 10.0.0.8 sam@acme.io http://wiki.corp/x',
  ]
  for (const text of texts) {
    const once = redact(text)
    assert.deepEqual(findings(once), [], once)
    assert.equal(redact(once), once)
  }
})

test('16 KB of adversarial input is redacted quickly', () => {
  for (const unit of [
    '/a ',
    'token=a1b2c3d4 ',
    '~/a',
    'a@b.co ',
    '1.2.3.4 ',
    'C:\\a b\\',
    'a.',
    '1:',
  ])
    for (const policy of [strict, defaultPolicy]) {
      const text = unit.repeat(16384).slice(0, 16384)
      quickly(1500, unit, () => {
        try {
          applyPolicy([text, text], policy)
        } catch (error) {
          assert.ok(error.reason, error.stack)
        }
      })
    }
})
