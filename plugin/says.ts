// What bb says about a thread's next message, in one place. The server checks
// again when a message is sent, so none of this decides anything, and no words may
// promise more than the panel can know.
import type { Pause } from './group.ts'

export type Mode =
  'Auto' | 'Inherited' | 'Paused' | 'Checking' | 'Unknown' | 'Mismatch' | 'Local'
export type Cause =
  Pause | 'stopped' | 'slow' | 'failed' | 'offline' | 'space' | 'parent' | 'changing'

// The first is seen. The second is heard, because "Off" alone says too little.
export const labels: Record<Mode, readonly [string, string]> = {
  Auto: ['Sharing', 'Sharing on'],
  Inherited: ['Sharing', 'Sharing on'],
  Paused: ['Sharing paused', 'Sharing paused'],
  Checking: ['Checking', 'Checking whether this is shared'],
  Unknown: ['Can’t tell', 'Can’t tell whether this is shared'],
  Mismatch: ['Off', 'Sharing off'],
  Local: ['Off', 'Sharing off'],
}

// Only the Space knows whether these are over, and it tells nobody. The next message
// may then be shared before bb looks again, so the words can't promise that it stays.
const asked = new Set<Cause | undefined>([
  'readers',
  'writer',
  'agreement',
  'returning',
  'stopped',
])
export const lastChecked = (cause?: Cause) => asked.has(cause)
export const heard = (mode: Mode, cause?: Cause) =>
  labels[mode][1] + (lastChecked(cause) ? ' when last checked' : '')

// Somebody unknown matters most to whoever decides by a list, so a short one
// never leaves out an account without a name in favour of one with a name.
export function few(
  ids: readonly string[],
  nameOf: (id: string) => string | undefined,
  most: number,
) {
  const nameless = ids.filter((id) => !nameOf(id)).slice(0, most)
  return [
    ...ids.filter((id) => nameOf(id)).slice(0, most - nameless.length),
    ...nameless,
  ].map((id) => nameOf(id) || id)
}

export const others = (n: number) => (n === 1 ? '1 other' : n + ' others')

// Name a few and count the rest. An account without a name shows its ID.
export function people(
  ids: readonly string[],
  nameOf: (id: string) => string | undefined,
  me?: string,
) {
  const rest = ids.filter((id) => id !== me)
  const names = [...(me && ids.includes(me) ? ['You'] : []), ...few(rest, nameOf, 4)]
  const more = ids.length - names.length
  if (more) names.push(others(more))
  return names.length < 2
    ? (names[0] ?? '')
    : names.slice(0, -1).join(', ') + ' and ' + names.at(-1)
}

const causes: Record<Exclude<Cause, 'section-renamed'>, string> = {
  readers:
    'The people who can read this Space changed. Open Droidspace to see how. Sharing starts again once you confirm, or once exactly the same people as before can read it.',
  writer:
    'This account can’t write to the Space now. Sharing starts again by itself when the owner of the Space gives write access back. If what you shared here is hidden then, you have to confirm first.',
  agreement:
    'You haven’t agreed to what stays readable if you are removed or made a reader. Open Droidspace to read it. Sharing starts again by itself once you agree.',
  returning:
    'What you shared here before is hidden now, and your next shared message would make all of it readable again. Open Droidspace to decide. Sharing starts again once you confirm.',
  'section-deleted':
    'The section that shared this thread was deleted. Sharing doesn’t start again by itself. To share again, stop sharing in Settings, create a new shared section and move this thread there.',
  stopped:
    'Nobody can read this Space now, because its owner shared too much. Only its owner can change that, and then sharing starts again by itself.',
  slow: 'Droidspace is still reading the Space.',
  failed: 'Droidspace didn’t answer.',
  offline: 'This page has lost its connection to bb.',
  space: 'The Space can’t be reached.',
  parent:
    'This thread may share through a parent thread, and bb doesn’t show that one here.',
  changing: 'A setting is being changed.',
}
export const because = (cause: Cause, section?: string) =>
  cause === 'section-renamed'
    ? `The section was renamed. Sharing starts again by itself when it is called “${section ?? 'its old name'}” again.`
    : causes[cause]

/** The sentence for the next message, and what belongs to it. */
export function says({
  mode,
  cause,
  section,
  others,
  since,
}: {
  mode: Mode
  cause?: Cause
  section?: string
  // Who else can read it, in words. Empty if nobody else can.
  others?: string
  // When its section was opened to threads of other projects, if that is news here.
  since?: string
}): [string, string] {
  const why = cause ? because(cause, section) : ''
  switch (mode) {
    case 'Auto':
    case 'Inherited':
      return [
        `Your next message and the answer go to ${others || 'this Space'}.`,
        [
          !others && 'Only you can read it now.',
          'Unless a check or your filter stops it.',
          mode === 'Inherited' && 'This thread shares through a parent thread.',
          since && `New since ${since}.`,
        ]
          .filter(Boolean)
          .join(' '),
      ]
    case 'Paused':
      return lastChecked(cause)
        ? [
            'Sharing was paused when we last checked. Your next message stays here unless that has changed.',
            `${why} To be sure that your next message isn’t shared, move this thread to a section that doesn’t share.`,
          ]
        : ['Sharing is paused: your next message stays here.', why]
    case 'Checking':
      return [
        'Checking who can read this.',
        'Until that’s done, your next message may be shared.',
      ]
    case 'Unknown':
      return [
        'We can’t tell right now. Your next message may be shared.',
        `${why} To be sure that it isn’t, move this thread to a section that doesn’t share.`,
      ]
    case 'Mismatch':
      return [
        'Your next message stays here.',
        'This section only shares threads from another project.',
      ]
    case 'Local':
      return ['Your next message stays here.', why]
  }
}

// What the settings say about a project whose Space is still being read. Nothing at first,
// because mostly the answer is there in a moment.
export const unread = {
  quiet: ['', ''],
  reading: [
    'Checking whether this is shared',
    'Until that’s done, new messages may be shared.',
  ],
  slow: ['Can’t tell whether this is shared', causes.slow + ' New messages may be shared.'],
}
/** What it says when a server is silent. Nobody can do anything about that here. */
export const silent = {
  space: 'This Space can’t be reached right now.',
  tries: 'Droidspace keeps trying.',
  project: causes.space + ' New messages may be shared.',
}
/** For a whole project. `because` speaks of one thread. */
export const deleted =
  'The section was deleted. To share again, stop sharing and create a new shared section.'
