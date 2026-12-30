// Produce a standalone Git source tree. Never install, tag or push here.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// Both installation paths use these explicit lists. Include new frontend
// imports in app because bb rebuilds the frontend for path installations.
export const app = [
  'app.tsx',
  'appeared.ts',
  'bb-menu.tsx',
  'settings.tsx',
  'onboarding.tsx',
  'mark.svg',
  'history.tsx',
  'conversation.tsx',
  'decision.tsx',
  'reader.ts',
  'kept.ts',
  'says.ts',
  'sent.ts',
  'unshared.tsx',
  'copies.tsx',
  'mirror.tsx',
  'more-below.tsx',
  'notice.tsx',
  'readers.tsx',
  'skip-reason.ts',
  'filter-policy.ts',
]
export const sources = {
  src: [
    'agent-text.mjs',
    'agreement.mjs',
    'apps.mjs',
    'archive.mjs',
    'before-removal.mjs',
    'bounded.mjs',
    'brief.mjs',
    'build.mjs',
    'cache.mjs',
    'catalog.mjs',
    'catchup.mjs',
    'client.mjs',
    'collaboration.mjs',
    'coming-back.mjs',
    'commands.mjs',
    'conversation.mjs',
    'defs.json',
    'evidence.mjs',
    'filter.mjs',
    'former.mjs',
    'gitLink.json',
    'handoff.mjs',
    'history.mjs',
    'identities.mjs',
    'kinds.mjs',
    'landscape.mjs',
    'left-out.mjs',
    'line.mjs',
    'lenses.mjs',
    'limit.mjs',
    'linear.mjs',
    'links.mjs',
    'memory.mjs',
    'message.json',
    'model.mjs',
    'named.mjs',
    'names.mjs',
    'namespace.mjs',
    'notion.mjs',
    'pair-metadata.mjs',
    'profile.mjs',
    'remote.mjs',
    'removal.mjs',
    'repair.mjs',
    'recall.mjs',
    'refusal.mjs',
    'room.mjs',
    'secret-rules.mjs',
    'secrets.mjs',
    'signpost.mjs',
    'slack.mjs',
    'sources.mjs',
    'space.json',
    'text-size.mjs',
    'thread.json',
    'transport.mjs',
    'turns.mjs',
    'updates.mjs',
    'vault.mjs',
    'why.mjs',
    'wire.mjs',
  ],
  plugin: [
    ...app,
    'server.ts',
    'host.ts',
    'mirrors.ts',
    'mirror-model.ts',
    'ends.ts',
    'excerpt.ts',
    'filter.ts',
    'group.ts',
    'pair.ts',
    'invite.ts',
    'lookup.ts',
    'publication.ts',
    'actions.ts',
  ],
}

// Identify the source for support and deployment checks. The tree is the Git ID
// of this directory's content, which stays the same in a republished history.
// A copy without Git can receive the values from its packager.
export function sourceBuild(root, supplied = process.env.DROIDSPACE_BUILD) {
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const id = /^[0-9a-f]{40}([0-9a-f]{24})?$/
  if (supplied) {
    const { commit, tree, modified } = JSON.parse(supplied)
    if (
      ![commit, tree].every((x) => x === null || id.test(x)) ||
      ![null, true, false].includes(modified)
    )
      throw Error('Invalid DROIDSPACE_BUILD')
    return { version, commit, tree, modified }
  }
  try {
    const git = (...args) =>
      execFileSync('git', ['--no-optional-locks', '-C', root, ...args], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim()
    // Fails unless this directory is itself part of the commit.
    const tree = git('rev-parse', '--verify', 'HEAD:./')
    const commit = git('rev-parse', '--verify', 'HEAD^{commit}')
    if (!git('ls-files', 'plugin/package-native.mjs')) throw Error()
    const changes = git(
      'status',
      '--porcelain',
      '--',
      'package.json',
      'package-lock.json',
      'src',
      'plugin',
      'web',
    )
    if (!id.test(tree) || !id.test(commit)) throw Error()
    return { version, commit, tree, modified: changes !== '' }
  } catch {
    return { version, commit: null, tree: null, modified: null }
  }
}
export function stampBuild(build) {
  return (
    '// Generated at packaging time. Do not edit.\nexport const build = ' +
    JSON.stringify(build, null, 2) +
    '\n'
  )
}

export const skillPath = 'skills/droidspace/SKILL.md'
export function readSkill(root) {
  for (const dir of ['plugin', 'plugin/skills', 'plugin/skills/droidspace'])
    if (!lstatSync(join(root, dir)).isDirectory()) throw Error('Unexpected skill directory')
  const file = join(root, 'plugin', skillPath)
  if (!lstatSync(file).isFile()) throw Error('Expected regular skill file')
  const skill = readFileSync(file, 'utf8')
  if (!/^---\nname: droidspace\ndescription: .+\n---\n\s*\S/.test(skill))
    throw Error('Invalid Droidspace skill')
  return skill
}

export function packageNative(
  output,
  root = dirname(import.meta.dirname),
  build = sourceBuild(root),
) {
  function read(path) {
    const file = join(root, path)
    if (!lstatSync(file).isFile()) throw Error('Expected a regular release file: ' + path)
    return readFileSync(file, 'utf8')
  }
  const manifest = JSON.parse(read('plugin/package.json'))
  const project = JSON.parse(read('package.json'))
  const { name, version, type, license, bb, keywords, engines } = manifest
  if (
    name !== 'bb-plugin-droidspace' ||
    version !== project.version ||
    Object.keys(manifest.dependencies).join() !== 'zod' ||
    JSON.stringify(bb.skills) !== '["skills"]' ||
    bb.host !== './host.ts' ||
    bb.server !== './server.ts' ||
    bb.app !== './app.tsx'
  )
    throw Error('Review changed plugin manifest before packaging')

  // Production AT Protocol dependencies use Zod 3. Keep the SDK-facing
  // validator at the exact Zod 4 version in the plugin lock, under an alias.
  const lock = JSON.parse(read('package-lock.json'))
  const pluginLock = JSON.parse(read('plugin/package-lock.json'))
  const zod = pluginLock.packages['node_modules/zod']
  if (
    zod.resolved !== 'https://registry.npmjs.org/zod/-/zod-' + zod.version + '.tgz' ||
    !zod.version.startsWith('4.') ||
    zod.dependencies ||
    !zod.integrity ||
    lock.packages['node_modules/droidspace-zod']
  )
    throw Error('Review the validator dependency before packaging')
  for (const [pkg, current] of [
    [lock, project],
    [pluginLock, manifest],
  ]) {
    if (
      pkg.lockfileVersion !== 3 ||
      pkg.version !== version ||
      JSON.stringify(pkg.packages[''].dependencies) !== JSON.stringify(current.dependencies)
    )
      throw Error('Refresh release lockfiles before packaging')
  }
  const sdk = '@get-bb/plugin-sdk'
  const dependencies = {
    [sdk]: manifest.devDependencies[sdk],
    ...project.dependencies,
    'droidspace-zod': 'npm:zod@' + zod.version,
  }
  const packages = { '': { name, version, license, dependencies, engines } }
  for (const [key, entry] of Object.entries(lock.packages)) {
    if (!key || entry.dev) continue
    if (!entry.resolved?.startsWith('https://registry.npmjs.org/') || !entry.integrity)
      throw Error('Expected locked registry dependency: ' + key)
    packages[key] = entry
  }
  packages['node_modules/droidspace-zod'] = { ...zod, name: 'zod' }
  // bb rebuilds the host entry from source. Its provider bridge must resolve
  // locally, with SDK Zod 4 separate from the AT Protocol tree's Zod 3.
  function include(name) {
    const key = 'node_modules/' + name
    const entry = pluginLock.packages[key]
    const dest = name === 'zod' ? 'node_modules/' + sdk + '/' + key : key
    if (
      !entry?.integrity ||
      !entry.resolved?.startsWith('https://registry.npmjs.org/') ||
      (packages[dest] && packages[dest].integrity !== entry.integrity)
    )
      throw Error('Review host dependency ' + name)
    if (packages[dest]) return
    const { dev, ...locked } = entry
    packages[dest] = locked
    for (const dep of Object.keys(entry.dependencies ?? {})) include(dep)
    for (const peer of Object.keys(entry.peerDependencies ?? {}))
      if (!entry.peerDependenciesMeta?.[peer]?.optional) include(peer)
  }
  include(sdk)
  const json = (value) => JSON.stringify(value, null, 2) + '\n'
  const files = new Map([
    [
      'package.json',
      json({
        name,
        version,
        type,
        license,
        private: true,
        keywords,
        engines,
        dependencies,
        bb: {
          ...bb,
          branding: { ...bb.branding, icon: './plugin/mark.svg' },
          server: './plugin/server.ts',
          host: './plugin/host.ts',
          app: './plugin/app.tsx',
        },
      }),
    ],
    [
      'package-lock.json',
      json({ name, version, lockfileVersion: 3, requires: true, packages }),
    ],
    [skillPath, readSkill(root)],
    ['LICENSE', read('LICENSE')],
    ['README.md', read('plugin/NATIVE.md')],
    ['.gitignore', 'node_modules/\ndist/\n'],
  ])
  for (const [dir, names] of Object.entries(sources)) {
    if (!lstatSync(join(root, dir)).isDirectory())
      throw Error('Unexpected release directory')
    for (const file of names) {
      const path = dir + '/' + file
      const code = read(path)
      files.set(
        path,
        dir === 'plugin'
          ? code.replace(/from ['"]zod['"]/g, "from 'droidspace-zod'")
          : code,
      )
    }
  }
  files.set('src/build.mjs', stampBuild(build))
  if (
    !files.get('plugin/server.ts')?.includes("from 'droidspace-zod'") ||
    !files.has('plugin/app.tsx')
  )
    throw Error('Review plugin entry points')

  const sums = [...files.keys()]
    .sort()
    .map(
      (path) =>
        createHash('sha256').update(files.get(path)).digest('hex') + '  ' + path + '\n',
    )
  files.set('SHA256SUMS', sums.join(''))

  mkdirSync(output, { mode: 0o700 })
  try {
    for (const name of ['src', 'plugin', dirname(skillPath)])
      mkdirSync(join(output, name), { recursive: true })
    for (const [file, code] of files)
      writeFileSync(join(output, file), code, { flag: 'wx' })
  } catch (error) {
    rmSync(output, { recursive: true, force: true })
    throw error
  }
  return version
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3)
    throw Error('Usage: node plugin/package-native.mjs NEW_DIRECTORY')
  const output = resolve(process.argv[2])
  const version = packageNative(output)
  console.log('Prepared standalone Droidspace Git source', version, 'at', output)
}
