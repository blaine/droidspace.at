import { isValidDatetime, isValidTid, parseAtUriString } from '@atproto/syntax'

// Publisher-selected excerpt. Only the values are Colibri message records.
const channel =
  'at:space/did:web:atlas.example/social.colibri.beta.channel.text/3m2aqk2j7ya2a'
const message = 'social.colibri.beta.message'

export const sample = {
  channel,
  title: 'Offline map testing',
  messages: [
    {
      uri: `${channel}/did:web:pine.example/${message}/3m2aqk2j7yb2a`,
      value: {
        $type: message,
        text: 'Can you try the ferry route in airplane mode?',
        createdAt: '2026-07-01T11:00:00Z',
      },
    },
    {
      uri: `${channel}/did:web:reed.example/${message}/3m2aqk2j7yc2a`,
      value: {
        $type: message,
        text: 'Both stops are visible after an interrupted refresh.',
        createdAt: '2026-07-01T11:10:00Z',
        updatedAt: '2026-07-01T11:11:00Z',
        parent: { did: 'did:web:pine.example', rkey: '3m2aqk2j7yb2a' },
      },
    },
  ],
}

function check(ok) {
  if (!ok) throw new TypeError('Invalid or unsupported Colibri text excerpt')
}

export function convert({ channel, title, messages }) {
  const ref = parseAtUriString(channel, { type: 'space' })
  check(ref.success && ref.value.spaceType === 'social.colibri.beta.channel.text')
  check(isValidTid(ref.value.skey) && !ref.value.authorDid && !ref.value.hash)
  check(Array.isArray(messages) && messages.length > 0 && messages.length <= 256)

  let remaining = 64 * 1024
  function take(value, max) {
    check(typeof value === 'string' && value.isWellFormed() && value.trim())
    const bytes = Buffer.byteLength(value)
    remaining -= bytes
    check(bytes <= max && remaining >= 0)
    return value
  }
  const seen = new Set()
  return {
    $type: 'example.chat.channel',
    format: 'colibri-text/1',
    sourceId: channel,
    title: take(title, 1024),
    messages: messages.map(({ uri, value }) => {
      const parsed = parseAtUriString(uri, { type: 'space' })
      check(parsed.success && !seen.has(uri))
      const { authorDid, rkey } = parsed.value
      // A record key alone is ambiguous across both writers and channels.
      check(isValidTid(rkey) && uri === `${channel}/${authorDid}/${message}/${rkey}`)
      seen.add(uri)
      check(
        value.$type === message &&
          value.bridged === undefined &&
          value.forward === undefined,
      )
      check(isValidDatetime(value.createdAt))
      const row = {
        anchor: take(uri, 512),
        authorId: take(authorDid, 512),
        text: take(value.text, 2048),
        createdAt: value.createdAt,
      }
      if (value.updatedAt !== undefined) {
        check(isValidDatetime(value.updatedAt))
        row.updatedAt = value.updatedAt
      }
      return row
    }),
  }
}
