// An app reports after its runs, and readers see only its newest run and its newest stop. So
// whoever ran it can take back the reports before them, or they would fill the account.
import { isNewer, isReport, roster } from './apps.mjs'
import { hash } from './catalog.mjs'
import { roomIn, tooMany, waitFor } from './limit.mjs'
import { named } from './names.mjs'
import { appReport } from './namespace.mjs'
import { retryable, UsageError } from './refusal.mjs'
import { publicationOperation } from './transport.mjs'

export const reportsRole = 'withdraw:reports'
const command = 'droidspace withdraw reports'
const again = `Run ${command} again. It reviews what is left.`
const stale = 'The reports or the readers changed. Review the withdrawal again.'
// An app can share more reports during a review. How many it may be.
const during = 50
// The usual server allows an account 5,000 deletes in an hour, and counts every other write
// to a Space as two or three. So this many go at once, and the app can still share.
const most = 4000
// If the server says how much it still allows, a fifth of it stays for the app. Otherwise a
// few rounds would use up the limit for a day, and the app could share nothing until then.
const spares = (room) => !room || room.remaining - 200 >= room.limit / 5
// A program under the same home folder can use any sign-in that is there.
export const signOut = ({ profile }) =>
  ` Log out of this sign-in when you are done, because other programs of yours could delete with it: droidspace --profile ${profile} logout.`

function check(ok, reason) {
  if (!ok) throw new UsageError(reason)
}

// Sorts an account's reports by whether readers see them. Whatever goes has a newer one here
// that stays, so a row that is missing here can keep one too many, and never lose one.
export function reports(space) {
  const rows = []
  let unknown = 0
  return {
    add({ ref: { rkey, cid }, value, bytes }) {
      if (!isReport(value, rkey, space)) return unknown++
      const { at, installation, stopped } = value
      rows.push({ rkey, cid, at, bytes, key: installation + (stopped ? '/stop' : '/run') })
    },
    // Oldest first. Without the last `skip`, it is what an earlier read had.
    split(skip = 0) {
      const sorted = rows.toSorted((a, b) => (isNewer(a, b) ? 1 : -1))
      const newest = new Map()
      const before = sorted.slice(0, sorted.length - skip)
      for (const row of before) newest.set(row.key, row)
      const old = before.filter((row) => newest.get(row.key) !== row)
      return { old, kept: rows.length - old.length, unknown }
    },
    some: (test) => rows.some(test),
  }
}
const invalid = (count) =>
  count
    ? ` ${count} of your reports ${count === 1 ? 'is invalid. It stays' : 'are invalid. They stay'} and can't be taken back, because apps list counts ${count === 1 ? 'it' : 'them'}.`
    : ''
export const sizeOf = (rows) => rows.reduce((sum, { bytes }) => sum + bytes, 0)

async function own(project, space) {
  const found = reports(space)
  for await (const row of project.ownPages([appReport])) found.add(row)
  return found
}

export async function withdrawReports(args, account, session, resolve) {
  const { identifier: did, space, role } = session
  const [flag, approval, ...rest] = args
  check(
    !rest.length &&
      (flag === undefined || (flag === '--approve' && /^[0-9a-f]{64}$/.test(approval))),
    `Run ${command}, review the preview, and repeat it with --approve HASH.`,
  )
  // No app asks for it. While it is signed in, a program under the same home folder could
  // still use it, so the result says to log out.
  check(
    role === reportsRole,
    `Only a sign-in with the role ${reportsRole} can take back old reports, and it can do nothing else.`,
  )
  const project = account.open(space)
  const { result, members } = await project.snapshotWithCollections([], () => [], {
    alone: true,
  })
  check(result.snapshot.space === space, 'Unexpected Space.')
  check(
    members.some((m) => m.did === did && m.write),
    'Writer access required.',
  )
  const audience = roster(members)
  const found = await own(project, space)
  const choose = (skip) => {
    const { old, ...rest } = found.split(skip)
    return { ...rest, old: old.slice(0, most), left: Math.max(0, old.length - most) }
  }
  const digest = ({ old }, audience) =>
    hash([command, space, did, audience, old.map(({ rkey, cid }) => [rkey, cid])])
  let chosen = choose()
  const base = { space, untrusted: true, writer: did, op: 'withdraw reports' }
  // Readers count these as invalid, whatever wrote them, so they stay too.
  const other = chosen.unknown ? { unknown: chosen.unknown } : {}
  if (!chosen.old.length)
    return {
      ...base,
      status: 'nothing-left',
      keeps: chosen.kept,
      ...other,
      notice:
        'You have no old reports now. Readers see the newest run and the newest stop of each installation, so these stay.' +
        invalid(chosen.unknown) +
        signOut(session),
    }
  if (!approval)
    return {
      ...base,
      reports: chosen.old.length,
      bytes: sizeOf(chosen.old),
      from: chosen.old[0].at,
      to: chosen.old.at(-1).at,
      ...(chosen.left && { left: chosen.left }),
      keeps: chosen.kept,
      ...other,
      audience,
      ...(await named(
        resolve,
        members.map((m) => m.did),
      )),
      preview: true,
      approval: digest(chosen, audience),
      notice:
        (chosen.left
          ? `Only the oldest ${most} go now, because servers limit how much an account may delete in an hour. `
          : '') +
        'These reports go for good. The newest run and the newest stop of each installation stay, so readers see the same in apps list as before. What the apps shared stays too.' +
        invalid(chosen.unknown),
    }
  // Reports that an app shared since the review make no difference to it.
  for (let skip = 1; digest(chosen, audience) !== approval; skip++) {
    check(skip <= during, stale)
    chosen = choose(skip)
  }
  const keys = chosen.old.map(({ rkey }) => rkey)
  let room, sent
  try {
    // Each one has a newer one that stays, whatever was shared since. So only who may read
    // and write has to be the same as in the review.
    const allowed = (members) => {
      check(digest(chosen, roster(members)) === approval, stale)
      return true
    }
    sent = await project.withdraw(appReport, keys, allowed, (headers) =>
      spares((room = roomIn(headers))),
    )
  } catch (error) {
    if (publicationOperation(error) !== 'applyWrites') throw error
    const limit = tooMany(error)
    throw retryable(
      new UsageError(
        limit
          ? `The server takes no more requests for now, and some of the reports are still there. ${waitFor(limit.retryAfter)}. Until then, this account can't share anything, and neither can an app that uses it. Then run ${command} again. It reviews what is left.`
          : `The server didn't confirm the deletion, so some of the reports may still be there. ${again}`,
      ),
    )
  }
  const now = await own(project, space).catch(() => {
    throw retryable(
      new UsageError(`The deletion was sent, but it can't be checked now. ${again}`),
    )
  })
  const gone = new Set(keys.slice(0, sent))
  if (now.some((row) => gone.has(row.rkey)))
    throw retryable(new UsageError(`Some of the reports are still there. ${again}`))
  const { old, kept } = now.split()
  const early = sent < keys.length
  return {
    ...base,
    status: 'withdrawn',
    reports: sent,
    ...((early || chosen.left) && { left: old.length }),
    keeps: kept,
    at: new Date().toISOString(),
    notice:
      'These reports are gone. Readers see the same in apps list as before.' +
      (early
        ? ' Others are left. The server limits how much this account may write, so the command stopped while there is still room for what the app shares.'
        : chosen.left
          ? ' Others are left. The server limits how much this account may write, and the app needs some of that.'
          : '') +
      (early || chosen.left
        ? ` ${waitFor(room?.resetIn ?? 3600)}, then run ${command} again.`
        : '') +
      signOut(session),
  }
}
