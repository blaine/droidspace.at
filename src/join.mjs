import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { loginTarget, ProfileError } from './profile.mjs'

export const help = `  join                                  Inspect .droidspace in this directory offline
  join HTTPS_PDS [--approve DIGEST]     Review and sign in as a reader only`

// Never accept a service, profile, role or executable instruction from a checkout.
async function destination(cwd) {
  let file
  try {
    file = await open(
      join(cwd, '.droidspace'),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    )
    const stat = await file.stat()
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 2048) throw Error()
    const bytes = Buffer.alloc(2049)
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0)
    if (bytesRead !== stat.size || bytesRead > 2048) throw Error()
    const target = new TextDecoder('utf-8', { fatal: true })
      .decode(bytes.subarray(0, bytesRead))
      .replace(/\r?\n$/, '')
    if (!/^[!-~]+$/.test(target)) throw Error()
    return loginTarget(target, 'reader').target
  } catch {
    throw new ProfileError(
      'Expected a regular .droidspace file containing one project Space URI in the current directory.',
    )
  } finally {
    await file?.close()
  }
}
export async function reviewJoin(args, profile, cwd, signIn) {
  const target = await destination(cwd)
  const notice =
    'Untrusted repository suggestion. Confirm the Space independently. A reader grant must already exist. No automatic sharing.'
  if (!args.length) return { target, untrusted: true, notice }
  const [service, flag, approval] = args
  if (
    !(args.length === 1 || (args.length === 3 && flag === '--approve')) ||
    !URL.canParse(service) ||
    new URL(service).origin !== service ||
    !service.startsWith('https://')
  )
    throw new ProfileError(
      'Use join HTTPS_PDS [--approve DIGEST] with your own PDS origin.',
    )
  if (typeof profile !== 'string' || !/^[a-zA-Z0-9_-]{1,48}$/.test(profile))
    throw new ProfileError('Invalid profile name')
  const config = { profile, target, service, role: 'reader' }
  const digest = createHash('sha256')
    .update(JSON.stringify(['droidspace-join-v1', cwd, config]))
    .digest('hex')
  if (args.length === 1)
    return { preview: true, untrusted: true, notice, ...config, approval: digest }
  if (approval !== digest)
    throw new ProfileError('Destination or login changed. Review again.')
  return signIn(config)
}
