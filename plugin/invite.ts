import { randomUUID } from 'node:crypto'
import { normalizeAndEnsureValidHandle } from '@atproto/syntax'
import { appsAfter } from '../src/before-removal.mjs'
import { ownerWords } from '../src/coming-back.mjs'
import { identityLookup } from '../src/identities.mjs'
import { z } from 'zod'
import type { Member } from './group.ts'

const role = z.enum(['reader', 'writer'])
const change = z.strictObject({ handle: z.string().min(1).max(254), role })
export const invitation = z.union([change, z.strictObject({ token: z.string().uuid() })])
const person = change.extend({ did: z.string() })
export const result = z.union([
  person.extend({
    stage: z.literal('review'),
    token: z.string(),
    readers: z.array(z.string()),
    // What write access can make readable again, for the owner to read before.
    comesBack: z.object({ about: z.string() }).optional(),
    // What the owner has to do afterwards for the apps that this stops.
    apps: z.object({ about: z.string() }).optional(),
  }),
  person.extend({ stage: z.literal('granted') }),
  z.object({ stage: z.enum(['unavailable', 'changed', 'existing', 'unconfirmed']) }),
])
export type InvitationResult = z.infer<typeof result>
type Owner = {
  did: string
  space: string
  grant: (
    did: string,
    role: string,
    allowed: (members: Member[]) => Promise<boolean>,
  ) => Promise<unknown>
  members: () => Promise<Member[]>
  // `past` says whether records of that account are hidden now.
  membersAnd: (did: string) => Promise<{ past?: string }>
  ownerCatalog: () => Promise<{ select: (names: string[]) => any[] }>
}
async function resolve(handle: string) {
  const info = await identityLookup({ limit: 6000 })(handle)
  if (info.handle !== handle || info.handle === 'handle.invalid') throw Error()
  return info.did
}
const stamp = (roster: Member[]) =>
  JSON.stringify(roster.map((m) => [m.did, m.read, m.write]).sort())

// Called through the connection queue, once per review or confirmation.
export function invitations(lookup = resolve) {
  let review:
    | {
        token: string
        until: number
        connection: string
        audience: string
        person: z.infer<typeof person>
      }
    | undefined
  return async (
    input: z.infer<typeof invitation>,
    api: Owner,
    roster: Member[],
    connection: string,
    current: () => Promise<boolean>,
  ): Promise<InvitationResult> => {
    if (api.did !== api.space.split('/')[1]) return { stage: 'unavailable' }
    if ('handle' in input) {
      const handle = normalizeAndEnsureValidHandle(input.handle.replace(/^@/, ''))
      const did = await lookup(handle)
      const person = { handle, did, role: input.role }
      const existing = roster.find((m) => m.did === did)
      if (existing) {
        if (
          did === api.did ||
          !existing.read ||
          existing.write !== (input.role === 'writer')
        )
          return { stage: 'existing' }
        if (!(await current())) return { stage: 'changed' }
        return { stage: 'granted', ...person }
      }
      // Never a reason to refuse. Without an answer, the words say that they may come back.
      const access = { did, read: true, write: input.role === 'writer' }
      const [{ past }, apps] = await Promise.all([
        access.write
          ? api.membersAnd(did).catch(() => ({ past: 'unknown' }))
          : { past: undefined },
        appsAfter(api, api.space, roster, [...roster, access], 'bb'),
      ])
      const about = Object.entries(ownerWords).find(([state]) => state === past)?.[1]
      if (!(await current())) return { stage: 'changed' }
      const token = randomUUID()
      review = {
        token,
        connection,
        person,
        until: Date.now() + 120000,
        audience: stamp(roster),
      }
      return {
        stage: 'review',
        token,
        ...person,
        readers: roster.filter((m) => m.read).map((m) => m.did),
        ...(about && { comesBack: { about } }),
        ...(apps && { apps }),
      }
    }
    const pending = review
    if (!pending || pending.token !== input.token || pending.connection !== connection)
      return { stage: 'changed' }
    review = undefined
    const { person } = pending
    if (
      pending.until <= Date.now() ||
      pending.audience !== stamp(roster) ||
      (await lookup(person.handle)) !== person.did ||
      !(await current()) ||
      pending.until <= Date.now()
    )
      return { stage: 'changed' }
    try {
      const allowed = async (latest: Member[]) =>
        pending.audience === stamp(latest) &&
        (await current()) &&
        pending.until > Date.now()
      if (!(await allowed(await api.members()))) return { stage: 'changed' }
      await api.grant(person.did, person.role, allowed)
      const member = (await api.members()).find((m) => m.did === person.did)
      if (member?.read && member.write === (person.role === 'writer') && (await current()))
        return { stage: 'granted', ...person }
    } catch {}
    return { stage: 'unconfirmed' }
  }
}
