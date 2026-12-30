// The plugin's handlers as bb calls them: an answer has to fit the contract, and to be JSON. bb
// refuses all of it if one field is undefined, which a test of the handler alone can't see.
import assert from 'node:assert/strict'

export const asBbDoes = (contract, handlers) =>
  Object.fromEntries(
    Object.entries(handlers).map(([name, handler]) => [
      name,
      async (...args) => {
        const answer = await handler(...args)
        const sent = contract[name].output.parse(answer)
        assert.deepEqual(sent, JSON.parse(JSON.stringify(sent)), name)
        return answer
      },
    ]),
  )
