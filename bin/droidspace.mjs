#!/usr/bin/env node
import { dirname, join } from 'node:path'
import { ProfileError, login, logout, profileFile, restore } from '../src/profile.mjs'
import { command, help, UsageError } from '../src/commands.mjs'
import { archive, help as archiveHelp } from '../src/archive.mjs'
import { archaeology, help as archaeologyHelp } from '../src/archaeology.mjs'
import { reviewJoin, help as joinHelp } from '../src/join.mjs'
import { why, help as whyHelp } from '../src/why.mjs'
import { connect } from '../src/transport.mjs'

async function input() {
  if (process.stdin.isTTY)
    throw new UsageError('Pipe the exact text or JSON through stdin.')
  const chunks = []
  let size = 0
  for await (const chunk of process.stdin) {
    size += chunk.length
    if (size > 131072) throw new UsageError('Input exceeds 128 KiB.')
    chunks.push(chunk)
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
}
const showLogin = (url, host) => {
  console.error(
    'Open this private sign-in link in a browser on this computer. Do not share it.',
  )
  console.error('Callback: http://' + host + '/callback\n' + url)
}
async function main(args) {
  const flag = args.indexOf('--profile')
  const profile =
    flag === -1 ? process.env.DROIDSPACE_PROFILE || 'default' : args.splice(flag, 2)[1]
  if (!profile || args.includes('--profile'))
    throw new UsageError('Specify one profile name.')
  const [op, service, target, role] = args
  if (!op || ['help', '-h', '--help'].includes(op))
    return console.log([help, joinHelp, whyHelp, archaeologyHelp, archiveHelp].join('\n\n'))
  const local = { cwd: process.cwd() }
  if (op === 'archive' && service !== 'export')
    return archive(args.slice(1), undefined, undefined, local)
  if (op === 'why' && args.at(-1) !== '--space')
    return why(args.slice(1), undefined, undefined, local)
  if (op === 'login') {
    if (args.length !== 4)
      throw new UsageError(
        'Use login HTTPS_PDS KEY owner or login HTTPS_PDS SPACE reader|writer.',
      )
    return login({ profile, service, target, role }, showLogin)
  }
  if (op === 'join')
    return reviewJoin(args.slice(1), profile, local.cwd, (config) =>
      login(config, showLogin),
    )
  if (op === 'logout' && args.length === 1) {
    await logout(profile)
    return { signedOut: profile }
  }
  const file = profileFile(profile)
  const session = await restore(profile)
  const account = await connect({ agent: session.agent })
  try {
    if (op === 'archaeology')
      return await archaeology(args.slice(1), account, session, local)
    if (op === 'archive' || op === 'why') {
      const handler = op === 'archive' ? archive : why
      return await handler(args.slice(1), account, session, local)
    }
    return await command(args, account, session, {
      input,
      stateDir: join(dirname(file), profile + '-state'),
    })
  } finally {
    await account.close()
  }
}
try {
  const result = await main(process.argv.slice(2))
  if (result !== undefined)
    console.log(JSON.stringify(result, null, result.profile ? 0 : 2))
} catch (error) {
  // OAuth and XRPC errors may include private URLs, request bodies or credentials.
  const safe =
    error instanceof UsageError || error instanceof ProfileError
      ? error.message
      : error.code === 'ENOENT'
        ? 'Profile or file missing. Check --profile or use login.'
        : error.error === 'SpaceNotFound'
          ? 'Space unavailable. Check the URI and membership.'
          : error instanceof SyntaxError
            ? 'Invalid JSON input.'
            : 'Request failed. Check arguments, account, Space access and approval freshness. Run droidspace help.'
  console.error(safe)
  process.exitCode = 1
}
