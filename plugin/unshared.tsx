// Which of a thread's last messages weren't shared, and why. "Published" beside it only says
// that an earlier copy exists.
import { useRealtime, useRpc } from '@get-bb/plugin-sdk/app'
import { useEffect, useState } from 'react'
import { when } from './notice.tsx'
import type { contract } from './server.ts'
import { isSkipReason, skipReasons } from './skip-reason.ts'

export type Unshared = {
  // Whether there was one that no person wrote. Nobody misses those.
  automatic: boolean
  // The newest first. One row has all that follow each other with the same reason.
  rows: {
    reason?: string
    count: number
    skippedAt: number
    // From the thread, so only if it can still be read there.
    at?: number
    text?: string
  }[]
}

// Without the texts until the line is open. If bb can't tell, nothing is said.
export function useUnshared(threadId: string, open: boolean) {
  const rpc = useRpc<typeof contract>()
  const [news, setNews] = useState(0)
  const [found, setFound] = useState<Unshared & { threadId: string }>()
  useRealtime('changed', () => setNews((n) => n + 1))
  // A message that stays here changes nothing about the Space, so only this says it.
  useRealtime('updated', () => setNews((n) => n + 1))
  useEffect(() => {
    let over = false
    rpc.call('unshared', { threadId, texts: open }).then(
      (data) => over || setFound(data ? { ...data, threadId } : undefined),
      () => over || setFound(undefined),
    )
    return () => {
      over = true
    }
  }, [threadId, open, news])
  return found?.threadId === threadId ? found : undefined
}

export function UnsharedTag({ rows }: Pick<Unshared, 'rows'>) {
  const count = rows.reduce((sum, row) => sum + row.count, 0)
  if (!count) return null
  return (
    <span className="ds-tag">
      {' '}
      {count === 1
        ? '1 recent message wasn’t shared'
        : `${count} recent messages weren’t shared`}
    </span>
  )
}

function Row({ row }: { row: Unshared['rows'][number] }) {
  const { reason, count, skippedAt, at, text } = row
  const time = at ? when(at) : 'skipped ' + when(skippedAt)
  const start = count > 1 ? `${count} messages, the last one ${time}` : time
  return (
    <div>
      {start[0].toUpperCase() + start.slice(1)}
      {text && (
        <>
          , “<bdi>{text}</bdi>”
        </>
      )}
      : {isSkipReason(reason) ? skipReasons[reason] : 'the reason wasn’t recorded'}.
    </div>
  )
}

// `later` is for a thread that doesn't share now, because there writing it again isn't enough.
export function UnsharedList({ rows, automatic, later }: Unshared & { later: boolean }) {
  if (!rows.length && !automatic) return null
  const one = rows.length === 1 && rows[0].count === 1
  return (
    <div className="ds-unshared">
      {rows.length > 0 && (
        <>
          <div>
            {one
              ? 'This message and its answer weren’t shared, and they won’t be sent later:'
              : 'These recent messages and their answers weren’t shared, and they won’t be sent later:'}
          </div>
          {rows.map((row, i) => (
            <Row key={i} row={row} />
          ))}
          <div>
            If others need {one ? 'it' : 'one of them'}, write it again
            {later && ' once this thread shares again'}. If the reason is in the message,
            change that first.
          </div>
        </>
      )}
      {automatic && (
        <div>
          Messages from other agents, automations or bb itself, and the answers to them,
          aren’t shared automatically{rows.length > 0 && ' and aren’t counted above'}. The
          only exception is the first message of a thread that an agent started.
        </div>
      )}
    </div>
  )
}
