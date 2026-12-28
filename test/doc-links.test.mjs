// A link in our docs has to lead to a file that is there, and to a heading that is in it.
// Links to other sites aren't checked.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'

const root = join(import.meta.dirname, '..')
const skipped = new Set(['node_modules', 'dist', 'coverage'])
// Only `.github` of the hidden folders has docs.
const seen = (name) => !skipped.has(name) && (!name.startsWith('.') || name === '.github')
function pages(at) {
  return readdirSync(at, { withFileTypes: true }).flatMap((entry) => {
    if (!seen(entry.name)) return []
    const path = join(at, entry.name)
    if (entry.isDirectory()) return pages(path)
    return entry.isFile() && /\.(?:md|html)$/.test(entry.name) ? [path] : []
  })
}
// What stands in a code block is an example.
const read = (path) => readFileSync(path, 'utf8').replace(/^```[^]*?^```/gm, '')
// The names that GitHub gives to headings. The second one of the same words ends with -1.
function headings(text) {
  const found = new Set()
  const count = {}
  for (const [, words] of text.matchAll(/^#{1,6}\s+(.*?)\s*$/gm)) {
    const name = words
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .replaceAll(' ', '-')
    const n = (count[name] = (count[name] ?? -1) + 1)
    found.add(n ? name + '-' + n : name)
  }
  for (const [, id] of text.matchAll(/\b(?:id|name)="([^"]+)"/g)) found.add(id)
  return found
}
const linksOf = (text) => {
  const words = text.replace(/`[^`\n]*`/g, '')
  return [
    ...words.matchAll(/\]\(<?([^)\s>]+)/g),
    ...words.matchAll(/^\[[^\]]+\]:\s*(\S+)/gm),
    ...words.matchAll(/\b(?:href|src)="([^"]+)"/g),
  ].map(([, link]) => link)
}
// Why a link leads nowhere, or undefined.
function broken(page, link) {
  if (/^[a-z][a-z+.-]*:|^\/|\$\{/i.test(link)) return
  const [path, name] = link.split('#').map(decodeURIComponent)
  const target = path ? join(dirname(page), path) : page
  if (!existsSync(target)) return 'no such file'
  if (name && statSync(target).isFile() && !headings(read(target)).has(name))
    return 'no such heading'
}

test('every link in the docs leads to a file and a heading that are there', () => {
  const found = []
  let count = 0
  for (const page of pages(root))
    for (const link of linksOf(read(page))) {
      count++
      const why = broken(page, link)
      if (why) found.push(`${page.slice(root.length + 1)}: ${link}, ${why}`)
    }
  assert.deepEqual(found, [])
  assert(count > 300, String(count))
})
test('a link to a missing file or heading is found', () => {
  const page = join(root, 'README.md')
  assert.equal(broken(page, 'docs/nothing.md'), 'no such file')
  assert.equal(broken(page, 'docs/apps.md#nothing'), 'no such heading')
  assert.equal(broken(page, 'docs/apps.md#bring-an-app'), undefined)
  assert.equal(broken(page, '#nothing'), 'no such heading')
})
