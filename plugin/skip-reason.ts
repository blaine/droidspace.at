// Shared by the server and the panel. A reason is one of these fixed words.
// Never add the matched text, its position or anything derived from it.
export const skipReasons = {
  secret: 'it may contain a password, key or token',
  'local-path': 'it contains a file path from this machine',
  'private-address': 'it contains an internal link, IP address or email address',
  'too-long': 'a message is over the length limit',
  empty: 'a message has no text',
  attachment: 'a message has an attachment',
  'prompt-type': 'the prompt was steered, grouped, automated or contains mentions',
  incomplete: 'a complete prompt and reply could not be confirmed',
  'owner-full':
    'this account owns the Space and has shared nearly as much as readers can load. Run droidspace withdraw list and take something back. After that, new exchanges are shared again by themselves, but not the skipped ones',
  'writer-full':
    'together with what the owner of the Space shared, this account shared as much as readers can load. Run droidspace withdraw list and take something back, or ask the owner to. After that, new exchanges are shared again by themselves, but not the skipped ones',
  stopped:
    'nobody can read this Space now, because its owner shared too much. Only its owner can change that, with droidspace withdraw list',
  'section-renamed':
    'the section was renamed. It won’t be sent later. New exchanges are shared again by themselves when the section has its old name',
  'section-deleted':
    'the section was deleted. It won’t be sent later. To share again, stop sharing in Settings, create a new shared section and move this thread there',
  access: 'Space access, the reader list or the sharing settings could not be confirmed',
} as const
export type SkipReason = keyof typeof skipReasons

// These last until somebody changes something, so every further exchange meets the same.
export const lasting = (reason?: SkipReason) =>
  reason === 'owner-full' ||
  reason === 'writer-full' ||
  reason === 'stopped' ||
  reason === 'section-renamed' ||
  reason === 'section-deleted'

export const isSkipReason = (value: unknown): value is SkipReason =>
  typeof value === 'string' && Object.hasOwn(skipReasons, value)

// `more` counts the exchanges before it that were skipped for the same reason.
export const skipNote = (reason?: unknown, more = 0) =>
  'Exchange skipped' +
  (more ? ', and ' + more + ' more before it' : '') +
  (isSkipReason(reason)
    ? ': ' + skipReasons[reason] + '.'
    : '. Check access and message eligibility.')

export class SkipError extends Error {
  readonly reason: SkipReason
  constructor(reason: SkipReason, message: string) {
    super(message)
    this.reason = reason
  }
}
