import type { Place } from './conversation.tsx'

// What became of a text that somebody shared. It belongs to that text, not to the form or
// the page it was sent from, because both can go away before the answer comes.
export type Status = {
  says: string
  again?: boolean
  made?: Place
  // Where to agree first, because this sign-in can't save it.
  elsewhere?: { page?: string }
}
export type Sent = {
  // Only its answer ends this. Until then, the same text can't be sent again.
  sending?: true
  // What to say while an earlier share may have arrived without an answer. A later refusal
  // is only about the later one, so nothing but a success ends this.
  unsure?: string
  status?: Status
  // The page it was sent from, and whether its form has shown that it was shared.
  page?: string
  seen?: true
}
export type Step = (before?: Sent) => Sent | undefined

const doubt = (before?: Sent) => before?.unsure && { unsure: before.unsure }

export const begun: Step = (before) => ({ ...doubt(before), sending: true })
export const ended =
  (status: Status, unsure = false): Step =>
  (before) =>
    unsure ? { unsure: status.says } : { ...(!status.made && doubt(before)), status }
/** For other words or another choice: a reason that is no longer true goes away. */
export const changed: Step = (before) =>
  before?.sending || before?.status?.made ? before : doubt(before) || undefined

/** What the last answer said, without a claim that is only about the last share. */
export const reason = ({ unsure, status }: Sent) =>
  unsure ? status?.says.replace(/\s*Nothing was shared\./, '') : status?.says
export const says = (sent: Sent) =>
  [reason(sent), sent.unsure].filter(Boolean).join(' ') || undefined
