// The only way to Droidspace: its command, with JSON in and out. This app never
// sees the login that the command uses.
import { spawnSync } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { check, InputError } from './check.mjs'

// refused: the same request will be refused again, and nothing was written.
// withdrawn: the writer took back the last record of this item. left: the new
// version was written all the same, and the message says how to take it back too.
// unsent: nothing was written. Otherwise nobody knows, and lost.mjs finds out.
// needs: the account has to do this first, and until then everything else that it shares
// is refused too. A run stops, and the message is for the operator.
export class PortError extends InputError {
  constructor(message, status = 1, needs) {
    super(message)
    this.needs = needs
    this.refused = status === 2
    this.withdrawn = status === 3 || status === 4
    this.left = status === 4
    this.unsent = [2, 3, 5].includes(status)
  }
}
// Droidspace marks the reason of a refusal as {"refused": "…"} on stdout. It names a rule
// or a field, and never repeats a record. With "needs", it is about the whole account. An
// older Droidspace marks nothing.
function markedIn(stdout) {
  try {
    const { refused, needs } = JSON.parse(stdout)
    if (typeof refused !== 'string') return {}
    const reason = refused.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim()
    const named = typeof needs === 'string' && /^[a-z-]{1,40}$/.test(needs)
    return { reason, ...(named && { needs }) }
  } catch {
    return {}
  }
}
// stderr is for people, and other programs write there too, with paths of this computer.
// So only an ID and a wait are taken from it.
export function failure(status, stdout = '', stderr = '') {
  const [command = 'droidspace withdraw RESOURCE_ID'] =
    /\bdroidspace withdraw [0-9a-f]{64}\b/.exec(stderr) ?? []
  const [wait = 'Wait a few minutes'] =
    /\bWait about \d{1,5} (?:minute|hour)s?\b/.exec(stderr) ?? []
  const { reason, needs } = status === 2 ? markedIn(stdout) : {}
  const messages = {
    2:
      reason || 'Droidspace refused the request and gave no reason that this app can show.',
    3: 'Your last record of this item was withdrawn, so nothing was shared.',
    4: `This version was shared, but the one before it was withdrawn. This app can't tell whether somebody withdrew the item or only that older version. The new version is still there. To take it back too, run ${command} with a withdraw:COLLECTION sign-in. If nobody withdrew the item, share it by hand.`,
    5: `A server takes no more requests for now, and nothing was written. ${wait}, then repeat this.`,
  }
  const unknown =
    'Droidspace failed. To see why, run droidspace apps list with the same --profile.'
  return new PortError(messages[status] ?? unknown, status ?? 1, needs)
}
export function profileName(value) {
  const ok = typeof value === 'string' && /^\w[\w-]{0,47}$/.test(value)
  check(ok, 'Use --profile NAME before the command.')
  return value
}

export function port(profile, env = process.env) {
  const file = env.DROIDSPACE_CLI || 'droidspace'
  check(file === 'droidspace' || isAbsolute(file), 'Use an absolute DROIDSPACE_CLI path.')
  // The command gets nothing else, above all no login for your source.
  const passed = ['HOME', 'PATH', 'TMPDIR', 'LANG', 'NODE_EXTRA_CA_CERTS']
  const known = passed.filter((name) => env[name]).map((name) => [name, env[name]])
  return async (args, value) => {
    const result = spawnSync(file, ['--profile', profileName(profile), ...args], {
      env: Object.fromEntries(known),
      encoding: 'utf8',
      input: value ? JSON.stringify(value) : '',
      timeout: 120_000,
      maxBuffer: 8 * 1024 * 1024,
    })
    if (result.error?.code === 'ENOENT')
      throw new PortError('Droidspace not found. Set DROIDSPACE_CLI to its path.')
    if (result.status !== 0) throw failure(result.status, result.stdout, result.stderr)
    try {
      return JSON.parse(result.stdout)
    } catch {
      throw new PortError('Droidspace gave an answer that is not JSON.')
    }
  }
}
