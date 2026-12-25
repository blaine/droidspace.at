// A publisher can generate both inputs without importing Droidspace.
import { convert, sample } from './discourse.mjs'
export const offer = {
  app: 'example.discourse.archive',
  version: 1,
  name: 'Forum notebook',
  summary: 'Bring a selected forum conversation into project search.',
  choices: [
    {
      id: 'topic',
      label: 'One reviewed topic',
      description:
        'Copy the full topic and all visible regular posts after operator review. No background imports.',
    },
  ],
}
if (import.meta.main) {
  const [op, mode] = process.argv.slice(2)
  if (op === 'offer' && !mode) console.log(JSON.stringify(offer))
  else if (op === 'capture' && (!mode || mode === '--sample')) {
    let input = ''
    if (!mode) {
      process.stdin.setEncoding('utf8')
      for await (const chunk of process.stdin) {
        input += chunk
        if (input.length > 2097152) throw Error('Topic too large')
      }
    }
    console.log(JSON.stringify(convert(mode ? sample : JSON.parse(input))))
  } else throw Error('Use offer or capture [--sample]')
}
