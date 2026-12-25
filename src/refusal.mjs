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
// A failure with an exit code of its own, which an app acts on.
const codes = new WeakMap()
export const codeOf = (error) => codes.get(error)
export function coded(code, error) {
  codes.set(error, code)
  return error
}
