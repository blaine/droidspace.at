// Every current record as a reader sees it now, for an app that keeps an index of a Space.
// Whoever follows this list drops what isn't on it, so it says what a read couldn't see.
import { dated, memoryAndState } from './memory.mjs'
import { isOld, namesWriter } from './recall.mjs'
import { coded, UsageError } from './refusal.mjs'
import { hasNoAccess } from './transport.mjs'

export const documentsHelp = `For search services and other indexes
  documents                          List every current record as a reader sees it, with its text, and say
                                     which writers and kinds are missing. Exits with 6 if this account
                                     can't read the Space, or the Space is gone`

export async function documents(project, space, lenses = []) {
  let read
  try {
    read = await memoryAndState(project, space, lenses)
  } catch (error) {
    if (!hasNoAccess(error)) throw error
    throw coded(
      6,
      new UsageError(
        "This account can't read the Space, or the Space is gone. An index that was made with this account has to delete its copy now.",
      ),
    )
  }
  const { view, state } = read
  // All of them, and not only the first few that an answer for people names.
  const writers = (state.excluded ?? [])
    .filter((row) => !row.collection)
    .map(({ repo, reason, retryAfter }) => ({
      ...{ repo, reason },
      ...(retryAfter !== undefined && { retryAfter }),
    }))
  // The rules for reading these come from one of those writers. Without them, nobody's
  // records of that kind are here.
  const kinds = [
    ...new Set([...(state.unmapped ?? []), ...(state.kept?.unmapped ?? [])]),
  ].sort()
  const complete = !writers.length && !kinds.length
  const list = view.resources.filter((item) => !isOld(item)).map(documentOf)
  const shown = list.filter(({ text }) => text)
  return {
    ...{ untrusted: true, space, complete },
    ...(!complete && { incomplete: { writers, kinds } }),
    ...{ total: shown.length, documents: shown },
  }
}
function documentOf(item) {
  const { id, kind, title, messageId, ref, revision, lens, heldBack, passages } = item
  const { repo, collection, rkey, cid } = ref
  const { createdAt, updatedAt = createdAt ?? revision } = dated(item)
  // A message has no title, and what stands there for one that is held back is ours.
  const own = !messageId || item.source !== 'droidspace'
  const titled = own && !heldBack?.fields.includes('title')
  return {
    ...{ repo, collection, rkey, cid, id, kind },
    ...(titled && title && { title }),
    ...(updatedAt && { updatedAt }),
    // With another mapping, or another choice by the owner, the text can be different although
    // the CID is the same.
    lens: lens.digest,
    // Names of writers stand beside their words, and no search looks in them.
    text: passages
      .filter((p) => !namesWriter(p))
      .map((p) => p.text)
      .join('\n\n'),
  }
}
