// Run only on reviewed local source. No Git history or parent checkout required.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isUtf8 } from 'node:buffer'
import { sourceBuild } from '../plugin/package-native.mjs'

const reviewed = new Set(
  `
.github/workflows/ci.yml
.gitignore
.prettierrc
CHANGELOG.md
CONTRIBUTING.md
LICENSE
README.md
SECURITY.md
VISION.md
bin/droidspace
bin/droidspace.mjs
docs/agents.md
docs/archaeology.md
docs/browser.md
docs/catchup.md
docs/cli.md
docs/conversation.md
docs/decisions.md
docs/dependency-review.md
docs/design.md
docs/federation.md
docs/hosting.md
docs/memory.md
docs/publication.md
docs/records.md
docs/recovery.md
docs/release.md
docs/sync.md
docs/walkthrough.html
docs/why.md
mcp/README.md
mcp/fixture.mjs
mcp/package-lock.json
mcp/package.json
mcp/protocol.test.mjs
mcp/server.mjs
package-lock.json
package.json
plugin/NATIVE.md
plugin/README.md
plugin/actions.test.mjs
plugin/actions.ts
plugin/activity.test.mjs
plugin/app.tsx
plugin/bb-menu.tsx
plugin/conversation.test.mjs
plugin/conversation.tsx
plugin/excerpt.test.mjs
plugin/excerpt.ts
plugin/filter-policy.ts
plugin/filter.test.mjs
plugin/filter.ts
plugin/group.test.mjs
plugin/group.ts
plugin/history.tsx
plugin/host.ts
plugin/incoming.test.mjs
plugin/install.mjs
plugin/install.test.mjs
plugin/invite.ts
plugin/mark.svg
plugin/mirror-model.ts
plugin/mirror.tsx
plugin/mirrors.ts
plugin/multispaces.test.mjs
plugin/navigation.test.mjs
plugin/onboarding.tsx
plugin/package-lock.json
plugin/package-native.mjs
plugin/package-native.test.mjs
plugin/package.json
plugin/pair.test.mjs
plugin/pair.ts
plugin/panel.test.mjs
plugin/publication.test.mjs
plugin/publication.ts
plugin/reader.ts
plugin/secret-rules.ts
plugin/server.test.mjs
plugin/server.ts
plugin/settings.tsx
plugin/skip-reason.ts
plugin/skills/droidspace/SKILL.md
plugin/tsconfig.json
plugin/visibility.test.mjs
plugin/web-handoff.test.mjs
scripts/bench-sync.mjs
scripts/demo.mjs
scripts/lexicons.mjs
scripts/rehearse.mjs
scripts/verify-plugin.mjs
src/archaeology.mjs
src/archive.mjs
src/bounded.mjs
src/brief.mjs
src/build.mjs
src/cache.mjs
src/catchup.mjs
src/client.mjs
src/collaboration.mjs
src/commands.mjs
src/defs.json
src/gitLink.json
src/join.mjs
src/landscape.mjs
src/message.json
src/model.mjs
src/namespace.mjs
src/pair-metadata.mjs
src/profile.mjs
src/recall.mjs
src/remote.mjs
src/repair.mjs
src/space.json
src/thread.json
src/transport.mjs
src/updates.mjs
src/vault.mjs
src/why.mjs
src/wire.mjs
test/archaeology.test.mjs
test/archive.test.mjs
test/bounded.test.mjs
test/browser.test.mjs
test/build.test.mjs
test/catchup.test.mjs
test/collaboration.test.mjs
test/commands.test.mjs
test/consent.mjs
test/decision.test.mjs
test/design.test.mjs
test/federation.test.mjs
test/git.mjs
test/join.test.mjs
test/lexicons.test.mjs
test/network.mjs
test/onboarding.test.mjs
test/pair.test.mjs
test/prior.test.mjs
test/profile.test.mjs
test/recall.test.mjs
test/records.test.mjs
test/rehearse.test.mjs
test/relay.test.mjs
test/remote.test.mjs
test/repair.test.mjs
test/resilience.test.mjs
test/sync.test.mjs
test/transport.test.mjs
test/updates.test.mjs
test/vault.test.mjs
test/web-limits.test.mjs
test/web-oauth.test.mjs
test/web.test.mjs
test/why.test.mjs
web/README.md
web/build.mjs
web/directory.mjs
web/handoff.mjs
web/link.mjs
web/oauth.mjs
web/pair.mjs
web/relay.mjs
web/server.mjs
web/start.mjs
web/ui/app.js
web/ui/connect.html
web/ui/connect.js
web/ui/history.css
web/ui/history.js
web/ui/index.html
web/ui/style.css
`
    .trim()
    .split('\n'),
)

const ignored = new Set([
  '.git',
  'node_modules',
  'mcp/node_modules',
  'plugin/node_modules',
  'plugin/dist',
  'coverage',
])
const sha = (data) => createHash('sha256').update(data).digest('hex')
const sensitive = [
  /\b(?:did:plc:[a-z2-7]{24}|thr_[a-z0-9]{10,}|proj_[a-z0-9]{10,})\b/i,
  /\/(?:Users|home)\/(?!example\/)[\w.-]+\/|[A-Z]:\\Users\\[\w.-]+\\/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|sk-|npm_|xox[baprs]-)[\w-]{20,}|\bAKIA[A-Z0-9]{16}/,
  /https?:\/\/[^\s/:]+:[^\s/@]+@|\bBearer\s+[\w.-]{16,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+/i,
  /["']?(?:password|api[_-]?key|access[_-]?token|client[_-]?secret|_authToken)["']?\s*[:=]\s*["']?[\w.+/-]{16,}/i,
]

export function snapshot(root, deny = [], native = false) {
  if (!lstatSync(root).isDirectory()) throw Error('Unsafe release directory')
  const files = new Map()
  function visit(dir) {
    for (const name of readdirSync(join(root, dir)).sort()) {
      const path = dir ? dir + '/' + name : name
      if (!native && ignored.has(path)) continue
      const file = join(root, path)
      const stat = lstatSync(file)
      if (stat.isDirectory()) {
        visit(path)
        continue
      }
      const allowed = native
        ? [
            'SHA256SUMS',
            'LICENSE',
            'README.md',
            '.gitignore',
            'package.json',
            'package-lock.json',
            'skills/droidspace/SKILL.md',
          ].includes(path) ||
          (reviewed.has(path) &&
            /^(src\/|plugin\/(?!.*\.test\.).+\.(tsx?|svg)$)/.test(path))
        : reviewed.has(path)
      if (!allowed)
        throw Error('Unreviewed release path (compare with scripts/rehearse.mjs)')
      if (!native && path === 'bin/droidspace') {
        if (!stat.isSymbolicLink() || readlinkSync(file) !== 'droidspace.mjs')
          throw Error('Invalid CLI link')
        files.set(path, { mode: 'link', data: Buffer.from('droidspace.mjs') })
        continue
      }
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 2 ** 22)
        throw Error('Unsafe release file ' + path)
      const data = readFileSync(file)
      if (!isUtf8(data) || data.includes(0)) throw Error('Binary file ' + path)
      const body = data.toString()
      let scan = body
      if (path === 'plugin/excerpt.test.mjs')
        scan = scan.replace("'-----BEGIN OPENSSH " + "PRIVATE KEY-----',", '')
      if (path === 'plugin/server.test.mjs')
        scan = scan.replace("password: '" + "never-return-this',", '')
      if (path === 'test/collaboration.test.mjs')
        scan = scan.replace('https://me:' + 'secret@example.invalid/secret', '')
      if (
        sensitive.some((pattern) => pattern.test(scan)) ||
        deny.some((term) => body.toLowerCase().includes(term.toLowerCase()))
      )
        throw Error('Privacy review required in ' + path)
      files.set(path, { mode: path === 'bin/droidspace.mjs' ? 0o755 : 0o644, data })
    }
  }
  visit('')
  return files
}

export function digest(files) {
  return sha(
    JSON.stringify(
      [...files.keys()]
        .sort()
        .map((path) => [path, files.get(path).mode, sha(files.get(path).data)]),
    ),
  )
}

function writeTree(root, files) {
  mkdirSync(root, { mode: 0o700 })
  for (const [path, { mode, data }] of files) {
    const file = join(root, path)
    mkdirSync(dirname(file), { recursive: true })
    if (mode === 'link') symlinkSync(data.toString(), file)
    else writeFileSync(file, data, { mode, flag: 'wx' })
  }
}

export function verify(files, native = false) {
  if (
    sha(files.get('LICENSE')?.data ?? '') !==
    'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30'
  )
    throw Error('Review Apache license')
  if (native) {
    const sums = [...files.keys()]
      .sort()
      .filter((path) => path !== 'SHA256SUMS')
      .map((path) => sha(files.get(path).data) + '  ' + path + '\n')
      .join('')
    if (files.get('SHA256SUMS')?.data.toString() !== sums)
      throw Error('Review native inventory')
  }
  const json = (path) => JSON.parse(files.get(path).data.toString())
  const version = json('package.json').version
  for (const prefix of native ? [''] : ['', 'plugin/', 'mcp/']) {
    const pkg = json(prefix + 'package.json')
    const lock = json(prefix + 'package-lock.json')
    if (
      !version ||
      pkg.name !==
        (prefix === 'mcp/'
          ? 'droidspace-mcp'
          : native || prefix
            ? 'bb-plugin-droidspace'
            : 'droidspace') ||
      pkg.private !== true ||
      pkg.license !== 'Apache-2.0' ||
      pkg.version !== version ||
      lock.version !== version ||
      lock.name !== pkg.name ||
      lock.lockfileVersion !== 3 ||
      lock.packages[''].version !== version ||
      lock.packages[''].license !== pkg.license
    )
      throw Error('Review manifest and lock')
    for (const [key, entry] of Object.entries(lock.packages)) {
      if (
        key &&
        (!/^https:\/\/registry\.npmjs\.org\/[\w@./+-]+\.tgz$/.test(entry.resolved) ||
          !/^sha512-[A-Za-z0-9+/]+=*$/.test(entry.integrity) ||
          entry.link ||
          (native && entry.dev))
      )
        throw Error('Review dependency origin or integrity')
    }
  }
  for (const [file, id] of Object.entries({
    space: '',
    defs: '.defs',
    gitLink: '.gitLink',
    message: '.message',
    thread: '.thread',
  }))
    if (json('src/' + file + '.json').id !== 'at.droidspace.project' + id)
      throw Error('Review Droidspace Lexicon namespace')
  return version
}

function main(args) {
  if (args.some((arg) => !['--inspect', '--deny-stdin'].includes(arg)))
    throw Error('Usage: node scripts/rehearse.mjs [--inspect] [--deny-stdin]')
  const deny = args.includes('--deny-stdin')
    ? readFileSync(0, 'utf8')
        .split(/\r?\n/)
        .map((x) => x.trim())
        .filter(Boolean)
    : []
  if (args.includes('--deny-stdin') && !deny.length) throw Error('Empty deny list')
  const files = snapshot(dirname(import.meta.dirname), deny)
  for (const path of reviewed)
    if (!files.has(path)) throw Error('Missing reviewed file ' + path)
  const version = verify(files)
  const build = sourceBuild(dirname(import.meta.dirname))
  const tmp = mkdtempSync(join(tmpdir(), 'droidspace-release-'))
  try {
    const source = join(tmp, 'source')
    const native = join(tmp, 'native')
    const cache = process.env.npm_config_cache || join(process.env.HOME, '.npm')
    const env = {
      PATH: process.env.PATH,
      HOME: tmp,
      TMPDIR: tmp,
      npm_config_cache: resolve(cache),
      npm_config_offline: 'true',
      npm_config_audit: 'false',
      npm_config_fund: 'false',
      GIT_CONFIG_NOSYSTEM: '1',
      // The private copy has no Git metadata. Stamp what it was copied from.
      DROIDSPACE_BUILD: JSON.stringify(build),
    }
    function run(cwd, command, ...argv) {
      execFileSync(command, argv, { cwd, env, stdio: ['ignore', 'inherit', 'inherit'] })
    }
    writeTree(source, files)
    if (digest(snapshot(source, deny)) !== digest(files)) throw Error('Source copy changed')
    function generate(out) {
      run(source, process.execPath, 'plugin/package-native.mjs', out)
      const tree = snapshot(out, deny, true)
      if (verify(tree, true) !== version) throw Error('Native version mismatch')
      return digest(tree)
    }
    const hash = generate(native)
    if (generate(join(tmp, 'repeat')) !== hash) throw Error('Native output changed')
    console.log('Source SHA256', digest(files), '\nNative SHA256', hash)
    console.log(
      'Source commit',
      build.commit ?? 'unknown',
      build.modified ? '(modified)' : '',
    )
    if (args.includes('--inspect')) return console.log('Inspection only. Tests skipped.')
    const tools = process.env.DROIDSPACE_BB_TOOLCHAIN
    if (tools) {
      if (!/^toolchain-[0-9.-]+$/.test(basename(tools)) || !lstatSync(tools).isDirectory())
        throw Error('Expected a trusted bb toolchain directory')
      cpSync(tools, join(tmp, '.bb', 'plugins', basename(tools)), {
        recursive: true,
        verbatimSymlinks: true,
      })
    }
    run(source, 'npm', 'ci', '--ignore-scripts')
    // Avoid prebuild-install's independent network fallback. Compile the
    // test PDS SQLite binding against headers from the local Node install.
    run(
      source,
      'npm',
      'rebuild',
      'better-sqlite3',
      '--build-from-source',
      '--nodedir=' + dirname(dirname(process.execPath)),
    )
    run(source, 'npm', 'run', 'check')
    const mcp = join(source, 'mcp')
    run(mcp, 'npm', 'ci', '--ignore-scripts')
    run(mcp, 'npm', 'test')
    const plugin = join(source, 'plugin')
    run(plugin, 'npm', 'ci', '--ignore-scripts')
    run(plugin, 'npm', 'test')

    const verified = join(tmp, 'verified')
    run(source, process.execPath, 'scripts/verify-plugin.mjs', verified)
    if (digest(snapshot(verified, deny, true)) !== hash)
      throw Error('Verified package changed')
    if (digest(snapshot(source, deny)) !== digest(files))
      throw Error('Build changed source')
    console.log('Local rehearsal passed. Public distribution requires separate review.')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2))
