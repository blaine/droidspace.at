import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Real install/reload are never invoked. Only the offline builder can be delegated.
const cli = `#!/bin/sh
set -eu
test "$1" = plugin
case "$2" in
 build)
   if [ ! -d "$HOME/bundle" ]; then
     "$BUILD_BB" plugin build
     cp -R dist "$HOME/bundle"
   else
     cp -R "$HOME/bundle" dist
   fi ;;
 list)
   if [ -e "$HOME/state" ]; then cat "$HOME/state"; else echo '{"plugins":[]}'; fi ;;
 install)
   test ! -e "$HOME/state"
   test "$3" = "$HOME/.droidspace/bb-plugin-droidspace"
   node -e 'let dir=process.argv[1]; let p=require(dir+"/package.json"); console.log(JSON.stringify({plugins:[{id:"droidspace",source:"path:"+dir,rootDir:dir,version:p.version,status:"running"}]}))' "$3" > "$HOME/state" ;;
 reload)
   test "$3" = droidspace
   if [ -e "$HOME/fail" ]; then mv "$HOME/fail" "$HOME/failed"; exit 1; fi
   echo reloaded >> "$HOME/reloads" ;;
 *) exit 1 ;;
esac
`

test('one-command installation, upgrade and rollback preserve profiles and registration', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'droidspace-install-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const parent = join(home, '.droidspace'),
    target = join(parent, 'bb-plugin-droidspace')
  mkdirSync(join(parent, 'profiles'), { recursive: true, mode: 0o700 })
  const profile = join(parent, 'profiles', 'fixture')
  writeFileSync(profile, 'untouched')
  writeFileSync(join(home, 'bb'), cli, { mode: 0o700 })
  const env = {
    HOME: home,
    FIXTURE_ZOD: join(import.meta.dirname, 'node_modules/zod'),
    PATH: home + ':' + process.env.PATH,
    npm_config_cache: join(home, 'cache'),
  }
  if (process.env.DROIDSPACE_TEST_REAL_BUILD === '1') {
    env.BUILD_BB = execFileSync('which', ['bb'], { encoding: 'utf8' }).trim()
    env.BUILD_NPM = execFileSync('which', ['npm'], { encoding: 'utf8' }).trim()
  } else
    cpSync(join(import.meta.dirname, 'dist'), join(home, 'bundle'), { recursive: true })
  writeFileSync(
    join(home, 'npm'),
    `#!/bin/sh
set -eu
test "$1" = ci
if [ ! -d "$HOME/bundle" ]; then exec "$BUILD_NPM" "$@"; fi
if [ -f app.tsx ]; then
  mkdir -p node_modules
  cp -R "$FIXTURE_ZOD" node_modules/zod
fi
`,
    { mode: 0o700 },
  )
  const run = (success = true) => {
    const result = spawnSync(process.execPath, ['install.mjs'], {
      cwd: import.meta.dirname,
      env,
      encoding: 'utf8',
    })
    assert.equal(result.status, success ? 0 : 1, result.stdout + result.stderr)
    return result.stderr
  }
  run()
  assert.deepEqual(readdirSync(target).sort(), [
    '.droidspace-install',
    'app.tsx',
    'bb-menu.tsx',
    'conversation.tsx',
    'dist',
    'filter-policy.ts',
    'history.tsx',
    'host.js',
    'landscape.mjs',
    'mark.svg',
    'mirror.tsx',
    'node_modules',
    'onboarding.tsx',
    'package.json',
    'reader.ts',
    'recall.mjs',
    'server.js',
    'settings.tsx',
    'skills',
    'skip-reason.ts',
  ])
  assert.deepEqual(readdirSync(join(target, 'node_modules')), ['zod'])
  assert.deepEqual(
    readFileSync(join(target, 'node_modules/zod/package.json')),
    readFileSync(join(env.FIXTURE_ZOD, 'package.json')),
  )
  const skill = 'skills/droidspace/SKILL.md'
  assert.deepEqual(JSON.parse(readFileSync(join(target, 'package.json'))).bb.skills, [
    'skills',
  ])
  assert.deepEqual(
    readFileSync(join(target, skill)),
    readFileSync(join(import.meta.dirname, skill)),
  )
  assert.deepEqual(readdirSync(join(target, 'dist')).sort(), [
    'app.css',
    'app.js',
    'app.meta.json',
  ])
  assert.match(readFileSync(join(target, 'history.tsx'), 'utf8'), /from '\.\/recall\.mjs'/)
  assert.deepEqual(
    readFileSync(join(target, 'recall.mjs')),
    readFileSync(join(import.meta.dirname, '../src/recall.mjs')),
  )
  const server = join(target, 'server.js')
  if (env.BUILD_BB) {
    execFileSync(env.BUILD_BB, ['plugin', 'build'], { cwd: target, env, stdio: 'pipe' })
  }
  const original = readFileSync(server, 'utf8')
  assert.ok(original.includes('droidspace'))
  writeFileSync(server, 'previous')
  writeFileSync(join(home, 'fail'), '')
  assert.match(run(false), /reload droidspace failed/)
  assert.equal(readFileSync(server, 'utf8'), 'previous')
  assert.ok(existsSync(join(home, 'failed')))
  run()
  assert.equal(readFileSync(server, 'utf8'), original)
  assert.equal(readFileSync(join(home, 'reloads'), 'utf8'), 'reloaded\nreloaded\n')
  const state = JSON.parse(readFileSync(join(home, 'state'), 'utf8'))
  const installed = JSON.parse(readFileSync(join(target, 'package.json'), 'utf8'))
  installed.version = state.plugins[0].version = '999.0.0'
  writeFileSync(join(home, 'state'), JSON.stringify(state))
  writeFileSync(join(target, 'package.json'), JSON.stringify(installed))
  assert.match(run(false), /Refusing a downgrade/)
  writeFileSync(
    join(home, 'state'),
    '{"plugins":[{"id":"droidspace","source":"elsewhere"}]}',
  )
  assert.match(run(false), /installed elsewhere/)
  assert.equal(readFileSync(profile, 'utf8'), 'untouched')
  assert.deepEqual(readdirSync(parent).sort(), ['bb-plugin-droidspace', 'profiles'])
})
