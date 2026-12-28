// Run on the same machine and under the same user as the bb server.
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'

import {
  app,
  sources,
  skillPath,
  readSkill,
  sourceBuild,
  stampBuild,
} from './package-native.mjs'

const root = dirname(import.meta.dirname)
const parent = join(homedir(), '.droidspace')
const usual = join(parent, 'bb-plugin-droidspace')
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const manifest = read(join(root, 'plugin/package.json'))
const marker = '.droidspace-install'

// Accept this project's preview and stable tags. A stable release is newer
// than every preview with the same three version components.
function versionOrder(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-preview\.(\d+))?$/.exec(version)
  if (!match) throw Error('Unsupported Droidspace release version')
  return match.slice(1).map((value) => (value === undefined ? Infinity : Number(value)))
}

function isDowngrade(previous, next) {
  const oldVersion = versionOrder(previous),
    newVersion = versionOrder(next)
  for (const [i, value] of oldVersion.entries()) {
    if (value !== newVersion[i]) return value > newVersion[i]
  }
  return false
}

function run(cwd, command, args, quiet = false) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    stdio: quiet ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    maxBuffer: 32 * 1024 * 1024,
  })
  if (result.error) throw result.error
  if (result.status !== 0)
    throw Error(command + ' ' + args.join(' ') + ' failed. Check your server and CLI.')
  return result.stdout
}
function installed() {
  const { plugins } = JSON.parse(run(root, 'bb', ['plugin', 'list', '--json'], true))
  const item = plugins.find((p) => p.id === 'droidspace')
  if (item && (item.source !== 'path:' + item.rootDir || !ours(item.rootDir)))
    throw Error('Droidspace is already installed elsewhere. Update it from that source.')
  return item
}
// A folder beside the usual one, under an earlier name, is updated where it is. bb
// keeps settings and secrets with the registered path. Anything else, such as a
// source checkout or a link to one, is not for this installer to replace.
function ours(dir) {
  if (dir === usual) return true
  if (dirname(dir) !== parent || !/^bb-plugin-droidspace-[\w.-]+$/.test(basename(dir)))
    return false
  const stat = lstatSync(dir, { throwIfNoEntry: false })
  if (!stat?.isDirectory() || stat.uid !== process.getuid()) return false
  const file = join(dir, 'package.json')
  return existsSync(file) && read(file).name === manifest.name
}
function build(stage) {
  const copy = (src, dest, files) => {
    mkdirSync(dest, { recursive: true, mode: 0o700 })
    for (const file of files) {
      const path = join(src, file)
      if (!lstatSync(path).isFile()) throw Error('Expected regular file ' + file)
      copyFileSync(path, join(dest, file))
    }
  }
  const buildRoot = join(stage, 'build')
  const plugin = join(buildRoot, 'plugin')
  const next = join(stage, 'next')
  const packages = ['package.json', 'package-lock.json']
  copy(root, buildRoot, packages)
  copy(join(root, 'src'), join(buildRoot, 'src'), sources.src)
  writeFileSync(join(buildRoot, 'src/build.mjs'), stampBuild(sourceBuild(root)))
  copy(import.meta.dirname, plugin, [...packages, ...sources.plugin, 'tsconfig.json'])
  const skill = readSkill(root)
  for (const dir of [plugin, next]) {
    mkdirSync(join(dir, dirname(skillPath)), { recursive: true, mode: 0o700 })
    writeFileSync(join(dir, skillPath), skill, { flag: 'wx' })
  }
  for (const dir of [buildRoot, plugin])
    run(dir, 'npm', [
      'ci',
      dir === plugin ? '--include=dev' : '--omit=dev',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
    ])
  run(plugin, 'bb', ['plugin', 'build'])
  const dist = join(plugin, 'dist')
  for (const part of ['app', 'server', 'host']) {
    const meta = read(join(dist, part + '.meta.json'))
    if (meta.pluginId !== 'droidspace' || meta.pluginVersion !== manifest.version)
      throw Error('Unexpected bundle metadata')
  }
  // bb path installs rebuild the React entry. Keep the frontend source and
  // its locked validator alongside the compiled server and frontend artifacts.
  copy(plugin, next, app)
  // The path install flattens the plugin directory. Keep the few modules that the
  // frontend takes from src inside the installation, where bb rebuilds the app.
  const shared = ['recall.mjs', 'landscape.mjs']
  copy(join(buildRoot, 'src'), next, shared)
  for (const name of app.filter((name) => /\.tsx?$/.test(name))) {
    const file = join(next, name)
    const code = readFileSync(file, 'utf8').replace(
      /(from ')\.\.\/src\/([\w-]+\.mjs')/g,
      (whole, from, path) =>
        shared.includes(path.slice(0, -1)) ? from + './' + path : whole,
    )
    if (/from ['"]\.\.\//.test(code))
      throw Error('Add what ' + name + ' imports to the installed frontend')
    writeFileSync(file, code)
  }
  mkdirSync(join(next, 'node_modules'))
  renameSync(join(plugin, 'node_modules/zod'), join(next, 'node_modules/zod'))
  copy(dist, next, ['server.js', 'host.js'])
  copy(dist, join(next, 'dist'), ['app.js', 'app.meta.json', 'app.css'])
  const { name, version, type, keywords, engines, bb } = manifest
  writeFileSync(
    join(next, 'package.json'),
    JSON.stringify({
      name,
      version,
      type,
      keywords,
      engines,
      bb: { ...bb, server: './server.js', host: './host.js' },
    }),
  )
  writeFileSync(join(next, marker), '1')
  return next
}
function install() {
  const confirmed = process.argv.length === 3 && process.argv[2] === '--yes'
  if ((!confirmed && process.argv.length !== 2) || manifest.name !== 'bb-plugin-droidspace')
    throw Error('Run node plugin/install.mjs from a full release')
  if (!existsSync(parent)) mkdirSync(parent, { mode: 0o700 })
  const stat = lstatSync(parent)
  if (!stat.isDirectory() || stat.mode & 0o077 || stat.uid !== process.getuid())
    throw Error('Expected a private ~/.droidspace directory (0700)')
  const current = installed()
  const target = current?.rootDir ?? usual
  let managed = true
  if (existsSync(target)) {
    managed =
      lstatSync(target).isDirectory() &&
      existsSync(join(target, marker)) &&
      readFileSync(join(target, marker), 'utf8') === '1'
    if (!managed && target === usual) throw Error('Refusing unmanaged installation')
    const previous = read(join(target, 'package.json'))
    if (previous.name !== manifest.name || !current || current.version !== previous.version)
      throw Error('Existing files do not match this bb server')
    if (isDowngrade(previous.version, manifest.version)) throw Error('Refusing a downgrade')
  } else if (current) throw Error('The registered plugin path is missing')
  const stage = mkdtempSync(join(parent, '.install-'))
  const backup = join(stage, 'previous')
  let complete = false
  try {
    const next = build(stage)
    const now = installed()
    if (now?.version !== current?.version || now?.rootDir !== current?.rootDir)
      throw Error('Installation changed during build')
    if (current) renameSync(target, backup)
    try {
      renameSync(next, target)
      run(
        parent,
        'bb',
        current
          ? ['plugin', 'reload', 'droidspace']
          : ['plugin', 'install', target, ...(confirmed ? ['--yes'] : [])],
      )
      const live = installed()
      if (live?.version !== manifest.version || live.status !== 'running')
        throw Error('Droidspace did not start')
    } catch (error) {
      if (current) {
        if (!existsSync(next)) renameSync(target, next)
        renameSync(backup, target)
        run(parent, 'bb', ['plugin', 'reload', 'droidspace'])
      } else if (!existsSync(next)) {
        // A CLI error can leave a registered path. Never remove live files.
        if (!installed()) renameSync(target, next)
        else console.error('Check bb plugin list. Files retained at', target)
      }
      throw error
    }
    // This installer didn't make those files, so it doesn't delete them either.
    if (!managed) {
      const kept = mkdtempSync(join(parent, '.previous-droidspace-'))
      renameSync(backup, kept)
      console.log('Kept the previous files at', kept)
    }
    complete = true
    console.log(
      'Droidspace',
      manifest.version,
      'running from',
      target,
      '· Refresh bb and open Droidspace',
    )
  } finally {
    if (complete || !existsSync(backup)) rmSync(stage, { recursive: true, force: true })
    else console.error('Previous installation retained at', backup)
  }
}
try {
  install()
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
