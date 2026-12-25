import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { build } from '../src/build.mjs'

// The stamp states where the source came from. The digest covers the files this
// process started with, so an edit made after packaging still shows up.
// Dependencies in node_modules are not covered.
export const inputs = ['package-lock.json', 'package.json', 'src', 'web', 'lenses']
export const stamp = 'src/build.mjs'

export function sourceDigest(files) {
  const rows = [...files]
    .filter(([path]) => path !== stamp)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([path, data]) => [path, createHash('sha256').update(data).digest('hex')])
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex')
}

export function running(root = dirname(import.meta.dirname)) {
  const files = new Map()
  function add(path, entry) {
    if (entry.isDirectory())
      for (const child of readdirSync(join(root, path), { withFileTypes: true }))
        add(path + '/' + child.name, child)
    else if (entry.isFile()) files.set(path, readFileSync(join(root, path)))
  }
  for (const entry of readdirSync(root, { withFileTypes: true }))
    if (inputs.includes(entry.name)) add(entry.name, entry)
  const { version } = JSON.parse(files.get('package.json'))
  return { ...build, version, digest: sourceDigest(files) }
}
