// The example source for the tests. Replace this together with src/source.mjs.
// The other tests work with whatever these functions describe.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sample from '../sample.json' with { type: 'json' }

export function example(dir) {
  const selector = join(dir, 'tasks.json')
  const write = (data) => writeFileSync(selector, JSON.stringify(data))
  const change = (edit) => {
    const data = JSON.parse(readFileSync(selector, 'utf8'))
    edit(data)
    write(data)
  }
  const task = (data) => data.items.find((i) => i.id === 'task-1')
  write(sample)
  return {
    selector,
    count: sample.items.length,
    preset: 'full',
    // One item, and words that only it has, before and after edit().
    item: 'task-1',
    words: 'pear tree',
    edited: 'south fence',
    edit: () =>
      change((data) =>
        Object.assign(task(data), {
          text: 'The gauge now stands by the south fence.',
          updatedAt: '2026-05-04T09:00:00.000Z',
        }),
      ),
    // The content changes, but the source gives no later time.
    quietEdit: () => change((data) => task(data).comments.pop()),
    remove: () => change((data) => data.items.shift()),
    // open() no longer returns what the operator approved.
    rename: () => change((data) => (data.name = 'Other tasks')),
    // The item can no longer be converted.
    damage: () => change((data) => delete task(data).title),
    // Add items until there are this many.
    grow: (total) =>
      change((data) => {
        for (let n = data.items.length + 1; n <= total; n++)
          data.items.push({ ...sample.items[1], id: 'task-' + n, title: 'Task ' + n })
      }),
  }
}
