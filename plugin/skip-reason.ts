// Shared by the server and the panel. A reason is one of these fixed words.
// Never add the matched text, its position or anything derived from it.
export const skipReasons = {
  secret: 'it may contain a password, key or token',
  'local-path': 'it contains a file path from this machine',
  'private-address': 'it contains an internal link, IP address or email address',
  'too-long': 'the message or its answer is too long',
  empty: 'the message or its answer has no text',
  attachment: 'the message or its answer has an attachment',
  // On receipts from earlier versions. Now it is one of the next three.
  'prompt-type': 'the prompt was steered, grouped, automated or contains mentions',
  automatic: 'it came from an agent, an automation or bb itself',
  grouped: 'it was sent together with other messages',
  mention: 'it mentions something with @, or uses a command or skill with /',
  retried:
    'the agent’s first attempt failed, and the answer came only when it was run again',
  incomplete:
    'the answer wasn’t complete, or bb couldn’t tell which message it belongs to. That can happen if you add a message while the agent is working. Then neither of the two is shared',
  edited: 'the message was edited before it was shared, so the old text stays here',
  'thread-changed':
    'the thread was moved, archived or changed before the message could be shared',
  'sharing-stopped': 'sharing was stopped before the message could be shared',
  disconnected: 'the Space was disconnected before the message could be shared',
  'owner-full':
    'this account owns the Space and has shared nearly as much as readers can load. Run droidspace withdraw list and take something back. After that, new exchanges are shared again by themselves, but not the skipped ones',
  'writer-full':
    'together with what the owner of the Space shared, this account shared as much as readers can load. Run droidspace withdraw list and take something back, or ask the owner to. After that, new exchanges are shared again by themselves, but not the skipped ones',
  stopped:
    'nobody can read this Space now, because its owner shared too much. Only its owner can change that, with droidspace withdraw list',
  'section-renamed':
    'the section was renamed. New exchanges are shared again by themselves when the section has its old name',
  'section-deleted':
    'the section was deleted. To share again, stop sharing in Settings, create a new shared section and move this thread there',
  agreement: 'you hadn’t agreed to what stays readable if you are removed or made a reader',
  returning:
    'what you shared here before is hidden, and sharing this would have made all of it readable again. Confirm that first in Settings → Project sharing',
  readers:
    'the people who can read this Space had changed, and you hadn’t confirmed them yet. Do that in Settings → Project sharing',
  access: 'Space access, the reader list or the sharing settings could not be confirmed',
} as const
export type SkipReason = keyof typeof skipReasons

// These last until somebody changes something, so every further exchange meets the same.
export const lasting = (reason?: SkipReason) =>
  reason === 'owner-full' ||
  reason === 'writer-full' ||
  reason === 'stopped' ||
  reason === 'section-renamed' ||
  reason === 'section-deleted' ||
  reason === 'agreement' ||
  reason === 'returning' ||
  reason === 'readers'

// A person ended sharing while the message was on its way.
export const byPerson = (reason?: SkipReason) =>
  reason === 'sharing-stopped' || reason === 'disconnected'

// The open line of a thread says it once for all its messages, so it isn’t part of the reason.
const neverLater = (reason: SkipReason) =>
  byPerson(reason) ||
  reason === 'thread-changed' ||
  reason === 'section-renamed' ||
  reason === 'section-deleted' ||
  reason === 'agreement' ||
  reason === 'returning' ||
  reason === 'readers'

// Nobody misses what no person wrote, or what its writer replaced. Whatever bb isn't sure of
// is a loss.
export const unmissed = (reason?: string) => reason === 'automatic' || reason === 'edited'
export const isLoss = ({ state, reason }: { state: string; reason?: string }) =>
  state === 'skipped' && !unmissed(reason)

export const isSkipReason = (value: unknown): value is SkipReason =>
  typeof value === 'string' && Object.hasOwn(skipReasons, value)

// `more` counts the exchanges before it that were skipped for the same reason.
export const skipNote = (reason?: unknown, more = 0) => {
  const later = more
    ? ' The skipped exchanges aren’t sent later.'
    : ' The skipped exchange isn’t sent later.'
  return (
    'Exchange skipped' +
    (more ? ', and ' + more + ' more before it' : '') +
    (isSkipReason(reason)
      ? ': ' + skipReasons[reason] + '.' + (neverLater(reason) ? later : '')
      : '. Check access and message eligibility.')
  )
}

export class SkipError extends Error {
  readonly reason: SkipReason
  constructor(reason: SkipReason, message: string) {
    super(message)
    this.reason = reason
  }
}
