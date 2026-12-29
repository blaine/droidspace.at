// Failures that will happen again if the same request is repeated unchanged.
// Any other failure proves nothing, above all once a write may have been sent.
const refused = new WeakSet()
export const isRefusal = (error) => refused.has(error)
export function refusal(error) {
  refused.add(error)
  return error
}
// Its message is safe to show.
export class UsageError extends Error {
  constructor(message) {
    super(message)
    refusal(this)
  }
}
// Nothing has the kind that somebody asked for. As a list with no items, agents took that for
// a Space without records.
export class UnknownKind extends UsageError {
  name = 'UnknownKind'
}
// A citation that was cut short, or an ID that was made to look like one, and that can't
// stand for one citation of the Space.
export class NoCitation extends UsageError {}
// Whoever publishes asks `allowed` right before the write, and it said no. Nothing was sent.
export class NotApproved extends Error {
  name = 'NotApproved'
  constructor() {
    super('Publication was not approved')
  }
}
// Whoever asked for a source and didn't get it can forget the gap in what they write.
export function unread(error) {
  if (!(error instanceof UsageError)) return error
  error.message += " If your text depends on it, say that you couldn't read it."
  return error
}
// For a check that also fails when something is only out of reach for now.
export function retryable(error) {
  refused.delete(error)
  return error
}
// Read what the caller sent. Bad input stays bad.
export function given(read) {
  try {
    return read()
  } catch (error) {
    throw refusal(error)
  }
}
// For work whose failure says nothing about the request, such as reading from
// another service, or following a write.
export async function unproven(run) {
  try {
    return await run()
  } catch (error) {
    throw retryable(error)
  }
}
// A failure during or after a write. Without this mark, a limit that a server reports
// proves that nothing was written.
const late = new WeakSet()
export const mayHaveWritten = (error) => late.has(error)
export function afterSending(error) {
  if (error instanceof Error) late.add(error)
  return error
}
export async function afterWrite(run) {
  try {
    return await unproven(run)
  } catch (error) {
    throw afterSending(error)
  }
}
// A failure with an exit code of its own, which an app acts on.
const codes = new WeakMap()
export const codeOf = (error) => codes.get(error)
export function coded(code, error) {
  codes.set(error, code)
  return error
}
