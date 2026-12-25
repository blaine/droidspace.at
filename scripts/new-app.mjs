// Start an independent app from starter/. It keeps no link to this checkout.
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'

const fail = (message) => {
  console.error(message)
  process.exit(1)
}
const [folder, ...rest] = process.argv.slice(2)
if (!folder || rest.length) fail('Use npm run app:new -- NEW_DIRECTORY')
const root = join(import.meta.dirname, '..')
// npm runs this in the checkout. A relative path belongs to the caller.
const dir = resolve(process.env.INIT_CWD ?? '.', folder)
const name = basename(dir)
if (!/^[a-z][a-z0-9-]{0,47}$/.test(name))
  fail('The folder names the app. Use lowercase letters, digits and hyphens.')
if (existsSync(dir) && readdirSync(dir).length) fail('Choose an empty or new directory.')

// Leave out what an editor or system may have put there.
const wanted = (path) => !/^\.(?!gitignore$)/.test(basename(path))
cpSync(join(root, 'starter'), dir, { recursive: true, filter: wanted })
cpSync(join(root, 'LICENSE'), join(dir, 'LICENSE'))
const file = join(dir, 'package.json')
const manifest = { ...JSON.parse(readFileSync(file, 'utf8')), name }
writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n')
console.log(`Created ${dir}
Next:
  cd ${dir}
  npm test
Then follow ${join(root, 'docs', 'build-an-app.md')}`)
