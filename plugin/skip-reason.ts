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
  access: 'Space access, the reader list or the sharing settings could not be confirmed',
} as const
export type SkipReason = keyof typeof skipReasons

export const isSkipReason = (value: unknown): value is SkipReason =>
  typeof value === 'string' && Object.hasOwn(skipReasons, value)

export const skipNote = (reason?: unknown) =>
  isSkipReason(reason)
    ? 'Exchange skipped: ' + skipReasons[reason] + '.'
    : 'Exchange skipped. Check access and message eligibility.'

export class SkipError extends Error {
  readonly reason: SkipReason
  constructor(reason: SkipReason, message: string) {
    super(message)
    this.reason = reason
  }
}
