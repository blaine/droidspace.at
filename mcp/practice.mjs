// The same tools over a practice Space (docs/practice.md). Practice sign-ins
// live only in its own process, so ask its reader command. Synthetic data only.
import { execFile } from 'node:child_process'
import { isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { ProfileError } from '../src/profile.mjs'
import { NoCitation, refusal, retryable, UnknownKind, UsageError } from '../src/refusal.mjs'
import { answer } from './server.mjs'

const [reader] = process.argv.slice(2)
if (process.argv.length !== 3 || !isAbsolute(reader)) {
  console.error('Usage: node practice.mjs ABSOLUTE_PATH_TO_PRACTICE_READER_FOLDER')
  process.exit(1)
}
const execute = promisify(execFile)
const forms = {
  apps: ['apps', 'list'],
  linear: ['linear', 'list'],
  notion: ['notion', 'list'],
  notion_quote: ['notion', 'quote'],
  slack: ['slack', 'list'],
}
// The command prints one line that is safe to show, and exits 2 for a refusal.
// Anything else, such as a crash, may name files on this machine.
function failure({ code, stderr = '' }) {
  const text = stderr.trim()
  if (text === 'This practice Space has stopped.') return new ProfileError(text)
  const known = [1, 2].includes(code) && /^[^\n]+$/.test(text)
  const general = /^(Request failed|Space unavailable)\./.test(text)
  const Known = /Nothing was listed, because there is no kind /.test(text)
    ? UnknownKind
    : /"dsc1_\S+" (is cut short|isn't a citation)/.test(text)
      ? NoCitation
      : UsageError
  const error = known && !general ? new Known(text) : Error('Practice command failed')
  return code === 2 ? refusal(error) : retryable(error)
}
await answer(async ([name, ...rest]) => {
  const args = [join(reader, 'droidspace'), ...(forms[name] ?? [name]), ...rest]
  const { stdout } = await execute(process.execPath, args, {
    maxBuffer: 2 ** 25,
    timeout: 60_000,
  }).catch((error) => {
    throw failure(error)
  })
  return JSON.parse(stdout)
})
