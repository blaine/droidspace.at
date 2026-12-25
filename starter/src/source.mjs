// REPLACE THIS FILE with a reader for your source. Three functions are used.
// This one reads a JSON file, so that everything can be tried offline.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { check, hash } from './check.mjs'

function load(path) {
  let data
  try {
    data = JSON.parse(readFileSync(path, 'utf8'))
  } catch {}
  check(data?.id && data.name && Array.isArray(data.items), 'No task list at ' + path)
  return data
}

// Turn what the operator typed into everything that their consent covers, such
// as the account and the project. selector must open the same source again. id
// must be durable and only this source's, because it alone tells after a new
// connection that the source is the same. A sync stops if any of this has
// changed. Never return a credential.
export async function open(selector) {
  const path = resolve(selector)
  const { id, name } = load(path)
  return { selector: path, id, name }
}

// Every item in scope. id must be durable. stamp is anything that changes when
// the item does, such as its update time and number of comments.
export async function list({ selector }) {
  return load(selector).items.map((item) => ({ id: item.id, stamp: hash(item) }))
}

// One complete item for src/record.mjs. Throw if it cannot be read in full.
export async function read({ selector }, id) {
  const item = load(selector).items.find((i) => i.id === id)
  check(item, 'No item ' + id + ' in this source.')
  return item
}
