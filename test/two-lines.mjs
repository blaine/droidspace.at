// What the page makes of an answer in two lines, in one piece, for tests of the server.
import { messagesOf } from '../web/ui/history.js'

export function whole(raw) {
  const [first, rest, end] = raw.split('\n')
  if (end !== '') throw Error('Expected two lines')
  const data = JSON.parse(first)
  const { resources, ...more } = JSON.parse(rest)
  const memory = { ...data.memory, ...more }
  return { ...data, memory: { ...memory, resources: [...messagesOf(data), ...resources] } }
}
