// Small independent readings of the Lexicon and the lens, for offline tests.
// The practice run checks the same record with a real manager.
import assert from 'node:assert/strict'
import document from '../lens.json' with { type: 'json' }
import lexicon from '../lexicon.json' with { type: 'json' }

const [lens] = document.lenses
export function validate(record) {
  function visit(spec, value, path) {
    if (spec.type === 'ref') return visit(lexicon.defs[spec.ref.slice(1)], value, path)
    if (spec.type === 'object') {
      for (const key of spec.required) assert(Object.hasOwn(value, key), path + '.' + key)
      for (const [key, item] of Object.entries(value)) {
        assert(spec.properties[key], 'undeclared ' + path + '.' + key)
        visit(spec.properties[key], item, path + '.' + key)
      }
    } else if (spec.type === 'array') {
      assert(Array.isArray(value) && value.length <= spec.maxLength, path)
      value.forEach((item) => visit(spec.items, item, path))
    } else if (spec.type === 'integer') assert(Number.isSafeInteger(value), path)
    else {
      assert.equal(typeof value, 'string', path)
      assert(Buffer.byteLength(value) <= (spec.maxLength ?? Infinity), path)
      if (spec.enum) assert(spec.enum.includes(value), path)
    }
    if (spec.const !== undefined) assert.equal(value, spec.const, path)
  }
  const { $type, ...value } = record
  assert.equal($type, lexicon.id)
  assert.equal($type, lens.collection)
  visit(lexicon.defs.main.record, value, 'record')
}

const at = (value, path) => path.split('.').reduce((v, key) => v[key], value)
export function project(record) {
  const text = (row, path) => {
    const value = at(row, path)
    assert(typeof value === 'string' && value.trim(), 'no text at ' + path)
    return value
  }
  assert.equal(at(record, lens.when.path), lens.when.equals)
  const passages = lens.passages.flatMap((map) =>
    (map.each ? at(record, map.each) : [record]).map((row) => ({
      field: map.field,
      anchor: text(row, map.anchor),
      text: text(row, map.text),
      ...(map.authorId && { authorId: text(row, map.authorId) }),
    })),
  )
  const names = passages.map((p) => p.field + ':' + p.anchor)
  assert.equal(new Set(names).size, names.length, 'a repeated anchor')
  return {
    title: text(record, lens.title),
    revision: text(record, lens.revision),
    passages,
  }
}
