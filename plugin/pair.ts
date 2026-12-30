import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { safeFetch } from '../src/bounded.mjs'
import { beginRemote } from '../src/remote.mjs'
import { loginTarget, targetSpace } from '../src/profile.mjs'

const field = z.string().min(1).max(2048)
const plan = z.strictObject({
  service: field,
  space: field,
  role: z.enum(['writer', 'reader']),
  invited: z.boolean().optional(),
  identifier: field,
  profile: z.string().regex(/^bb-[0-9a-f]{12}$/),
  secret: z.string().regex(/^[a-f0-9]{64}$/),
})
// A console claim can never select owner access. Only a local "create"
// request can construct an owner plan, using the resolved account's own DID.
const localPlan = plan.extend({ role: z.enum(['reader', 'writer', 'owner']) })
type Plan = z.infer<typeof localPlan>
const handle = z.string().min(1).max(254)
const direct = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('create'),
    handle,
    key: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/),
  }),
  z.strictObject({
    action: z.literal('join'),
    handle,
    space: field.max(1024),
    role: z.enum(['reader', 'writer']),
  }),
])
const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('describe'), space: field.max(1024) }),
  ...direct.options,
  z.strictObject({ action: z.literal('local') }),
  z.strictObject({
    action: z.enum(['collect', 'watch', 'stopWatch']),
    proof: z.string().regex(/^(?:local-bb|[a-z0-9-]{1,63}\.getbb\.app):[a-f0-9]{64}$/),
  }),
  z.strictObject({ action: z.literal('claim'), link: field }),
  z.strictObject({
    action: z.enum(['begin', 'resume', 'poll', 'approve', 'createAndConnect', 'cancel']),
    id: field,
  }),
])
const response = z.object({
  local: z.object({ token: field, challenge: field }).optional(),
  handles: z.record(field, z.string()).optional(),
  stage: z.enum([
    'waiting',
    'conflict',
    'expired',
    'retry',
    'recheck',
    'review',
    'login',
    'approve',
    'create',
    'denied',
    'mismatch',
    'declined',
    'membership',
    'stopped',
    'console',
    'interrupted',
    'connected',
    'manual',
    'cancelled',
    'error',
  ]),
  id: z.string().optional(),
  direct: z.boolean().optional(),
  details: localPlan.omit({ secret: true }).optional(),
  url: z.string().optional(),
  readers: z.array(field).optional(),
})
type Result = z.infer<typeof response>
export const pairContract = { input: command, output: response }

async function request(origin: string, action: string, body: Record<string, string>) {
  const safe = safeFetch({ responseMaxSize: 8192 })
  try {
    const r = await safe(origin + '/pair/' + action, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!r.ok) {
      await r.body?.cancel()
      throw Error()
    }
    return await r.json()
  } finally {
    await safe[Symbol.asyncDispose]()
  }
}
function claim(origin: string, code: string, collect = false) {
  return collect
    ? request(origin, 'collect', { proof: code })
    : request(origin, 'claim', { code })
}
const discovery = z.strictObject({
  identifier: field,
  service: field,
  secret: plan.shape.secret,
  issuer: field,
})
const dashboard = 'https://droidspace.at'
async function discover(handle: string) {
  return discovery.parse(await request(dashboard, 'start', { handle }))
}
type Remote = {
  url: string
  poll(): Promise<boolean>
  members(): { did: string; read: boolean; write: boolean }[]
  needsCreation?(): boolean
  approve(create?: boolean): Promise<unknown>
  cancel(): Promise<void>
}
export function pairing(
  available: (candidate?: Plan) => Promise<boolean>,
  save: (value: string) => Promise<void>,
  begin: (
    options: Plan & {
      origin: string
      browser?: boolean
      create?: boolean
      invited?: boolean
    },
  ) => Promise<Remote> = beginRemote,
  redeem = claim,
  resolve = discover,
) {
  // Local HTTP panels may lack SubtleCrypto. Keep the actual collection
  // proof on this server, with a separate tab token for watch and resume.
  const localKey = randomBytes(32)
  function collectionProof(token: string) {
    return token.startsWith('local-bb:')
      ? 'local-bb:' + createHmac('sha256', localKey).update(token).digest('hex')
      : token
  }
  let active:
    | {
        id: string
        origin: string
        plan: Plan
        remote?: Remote
        ready?: boolean
        issuer?: string
      }
    | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let busy = false,
    epoch = 0
  type Watch = {
    proof: string
    until: number
    timer?: ReturnType<typeof setTimeout>
    id?: string
    failure?: Result
  }
  let watch: Watch | undefined
  function stop() {
    clearTimeout(watch?.timer)
    watch = undefined
  }
  async function reset() {
    stop()
    epoch++
    clearTimeout(timer)
    const prev = active
    active = undefined
    await prev?.remote?.cancel().catch(() => {})
  }
  // Keep preparing the sign-in while the OS has suspended the bb tab.
  // Only the originating panel can recover the pairing ID. This worker
  // never consumes an OAuth callback, saves credentials or starts sharing.
  async function prepare(job: Watch) {
    if (watch !== job) return
    if (Date.now() >= job.until) {
      stop()
      return
    }
    const result = await run({ action: 'collect', proof: job.proof }, true)
    if (watch !== job) return
    if (result.stage === 'waiting' || result.stage === 'retry') {
      job.timer = setTimeout(() => void prepare(job), 2000)
      job.timer.unref()
    } else if (result.stage === 'review' && result.id) {
      const login = await run({ action: 'begin', id: result.id }, true)
      if (watch === job && login.stage === 'login') job.id = result.id
    } else {
      job.failure = result
      job.timer = setTimeout(stop, Math.max(0, job.until - Date.now()))
      job.timer.unref()
    }
  }
  async function run(input: z.infer<typeof command>, worker = false): Promise<Result> {
    const error = { stage: 'error' } as const
    if (input.action === 'local') {
      const token = 'local-bb:' + randomBytes(32).toString('hex')
      const challenge = createHash('sha256').update(collectionProof(token)).digest('hex')
      return { stage: 'waiting', local: { token, challenge } }
    }
    if (input.action === 'watch') {
      if (active || watch || busy) return error
      watch = { proof: input.proof, until: Date.now() + 180000 }
      void prepare(watch)
      return { stage: 'waiting' }
    }
    if (input.action === 'stopWatch') {
      if (watch?.proof === input.proof) await reset()
      return { stage: 'cancelled' }
    }
    if (!worker && watch && input.action === 'collect') {
      if (watch.proof !== input.proof) return error
      if (watch.failure) {
        const result = watch.failure
        stop()
        return result
      }
      if (!watch.id || busy) return { stage: 'waiting' }
      return run({ action: 'resume', id: watch.id })
    }
    if (watch && ['claim', 'join', 'create'].includes(input.action)) return error
    if ('id' in input && input.id !== active?.id)
      return input.action === 'resume' || input.action === 'poll'
        ? { stage: 'expired' }
        : error
    if (busy) return { stage: 'retry' }
    busy = true
    try {
      if (input.action === 'cancel') {
        await reset()
        return { stage: 'cancelled' }
      }
      if (input.action === 'create' || input.action === 'join') {
        if (active) return { stage: 'conflict' }
        const revision = epoch
        const choice = direct.parse(input)
        const target =
          choice.action === 'create'
            ? loginTarget(choice.key, 'owner')
            : loginTarget(choice.space, choice.role)
        const { issuer, ...identity } = await resolve(choice.handle)
        if (choice.action === 'join' && identity.identifier === choice.space.split('/')[1])
          return { stage: 'mismatch' }
        const data = localPlan.parse({
          ...identity,
          space: targetSpace(target, identity.identifier),
          role: target.role,
          profile: 'bb-' + randomBytes(6).toString('hex'),
        })
        if (!(await available(data)) || epoch !== revision) return { stage: 'conflict' }
        const id = randomUUID()
        active = { id, origin: dashboard, plan: data, issuer }
        timer = setTimeout(() => void reset(), 180000)
        timer.unref()
        input = { action: 'begin', id }
      }
      if (input.action === 'claim' || input.action === 'collect') {
        if (active) return error
        const link = new URL(
          input.action === 'claim' ? input.link : 'https://droidspace.at',
        )
        if (
          input.action === 'claim' &&
          (!/^https:\/\/[a-z0-9.-]+\/#bb=[0-9a-f]{64}$/.test(input.link) ||
            link.href !== input.link)
        )
          return error
        const revision = epoch
        if (!(await available()) || revision !== epoch) return error
        const response =
          input.action === 'collect'
            ? await redeem(link.origin, collectionProof(input.proof), true)
            : await redeem(link.origin, link.hash.slice(4))
        if (
          input.action === 'collect' &&
          typeof response === 'object' &&
          response !== null &&
          'waiting' in response &&
          response.waiting === true
        )
          return { stage: 'waiting' }
        const data = plan.parse(response)
        const allowed = await available(data)
        if (revision !== epoch) return error
        if (!allowed) return { stage: 'conflict' }
        const id = randomUUID()
        active = { id, origin: link.origin, plan: data }
        timer = setTimeout(() => void reset(), 180000)
        timer.unref()
        const { secret, ...details } = data
        return { stage: 'review', id, details }
      }
      if (!('id' in input)) return error
      const current = active
      if (!current || !(await available(current.plan)) || active !== current) throw Error()
      if (input.action === 'begin' && !current.remote) {
        const remote = await begin({
          ...current.plan,
          origin: current.origin,
          browser: worker,
          create: current.plan.role === 'owner',
          invited:
            current.plan.invited || (!!current.issuer && current.plan.role !== 'owner'),
        })
        const destination = new URL(remote.url)
        if (
          active !== current ||
          destination.protocol !== 'https:' ||
          destination.username ||
          destination.password ||
          destination.hash ||
          (current.issuer && current.issuer !== destination.origin)
        ) {
          await remote.cancel()
          throw Error()
        }
        current.remote = remote
        const { secret, ...details } = current.plan
        return {
          ...(current.issuer && { direct: true, id: current.id, details }),
          stage: 'login',
          url: remote.url,
        }
      }
      const remote = current.remote
      const { secret, ...details } = current.plan
      const restore = { id: current.id, details, ...(current.issuer && { direct: true }) }
      if (!remote && input.action === 'resume') return { stage: 'review', ...restore }
      if (!remote) throw Error()
      if (input.action === 'poll' || input.action === 'resume') {
        current.ready = await remote.poll()
        if (active !== current) throw Error()
        if (current.ready && remote.needsCreation?.())
          return { ...restore, stage: 'create' }
        return current.ready
          ? {
              ...restore,
              stage: 'approve',
              readers: remote
                .members()
                .filter((m) => m.read)
                .map((m) => m.did),
            }
          : { ...restore, stage: 'login', url: remote.url }
      }
      const create = input.action === 'createAndConnect'
      if (
        (!create && input.action !== 'approve') ||
        !current.ready ||
        create !== !!remote.needsCreation?.() ||
        (create && current.plan.role !== 'owner')
      )
        throw Error()
      const config = await remote.approve(create)
      if (active !== current) throw Error()
      clearTimeout(timer)
      stop()
      active = undefined
      if (!(await available(current.plan))) return { stage: 'manual' }
      try {
        await save(
          JSON.stringify(
            current.plan.role === 'owner'
              ? { ...(config as object), manage: true }
              : config,
          ),
        )
      } catch {
        return { stage: 'manual' }
      }
      return { stage: 'connected' }
    } catch (exception) {
      const checking = input.action === 'poll' || input.action === 'resume'
      const reason =
        exception instanceof Error && 'reason' in exception ? exception.reason : undefined
      if (checking && reason === 'retry' && active) return { stage: 'retry' }
      if (
        reason === 'recheck' &&
        active &&
        (input.action === 'approve' || input.action === 'createAndConnect')
      ) {
        active.ready = false
        return { stage: 'recheck' }
      }
      await reset()
      if (input.action === 'createAndConnect') return { stage: 'interrupted' }
      if (
        checking &&
        (reason === 'expired' ||
          reason === 'declined' ||
          reason === 'mismatch' ||
          reason === 'membership' ||
          reason === 'stopped')
      )
        return { stage: reason }
      if (checking) return { stage: 'denied' }
      // An older console can't pair a writer, and only its operator can change that.
      if (reason === 'console') return { stage: 'console' }
      return error
    } finally {
      busy = false
    }
  }
  return { run, reset }
}
