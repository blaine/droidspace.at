// What has ended, so that whatever still runs for it stops, and nothing else does. For the
// connected accounts and for the projects that share.

// An account in a Space. Not the connection, because the same account can come back with
// another sign-in, and sections from before connections had an ID don't name one.
export const accountId = ({ space, did }: { space: string; did: string }) =>
  JSON.stringify([space, did])

// It is gone, or it is there and something about it is different.
export type Why = 'gone' | 'changed'
type End = { why: Why; held: boolean }
const all = ''

/** Forgets each of these, also if one of them fails, and fails only after that. */
export async function forgetEach(ids: string[], forget: (id: string) => Promise<void>) {
  const errors: unknown[] = []
  for (const id of ids) await forget(id).catch((error) => errors.push(error))
  if (errors.length) throw errors[0]
}

export function endings() {
  // These lists only grow. If one began again with its connection, whatever ran before would
  // look like something new.
  const ends = new Map<string, End[]>()
  const of = (id: string) => [all, id].flatMap((key) => ends.get(key) ?? [])
  return {
    /**
     * Ends these, or everything. Call it before the first wait. Until the function that it
     * returns is called, they stay refused, also for what only begins then.
     */
    end(ids?: string[], why: Why = 'gone') {
      const made = [...new Set(ids ?? [all])].map((id) => {
        const end = { why, held: true }
        ends.set(id, [...(ends.get(id) ?? []), end])
        return end
      })
      return (instead = why) => {
        for (const end of made) Object.assign(end, { why: instead, held: false })
      }
    },
    /** Remembers how it is now, and says later whether something has ended since, and why. */
    watch() {
      const before = new Set([...ends.values()].flat().filter((end) => !end.held))
      return (id: string) => of(id).find((end) => !before.has(end))?.why
    },
    /** Whether nothing about it is ending right now. */
    open: (id: string) => !of(id).some((end) => end.held),
    /** Another number after each end. */
    count: (id: string) => of(id).length,
  }
}
export type Endings = ReturnType<typeof endings>
