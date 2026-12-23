import { SpaceRef } from '@atproto/syntax'
import schema from './space.json' with { type: 'json' }

// A Space type is part of its identity. Never try another namespace on failure.
export const namespace = schema.id
export const legacyNamespace = 'app.getbb.project'
export const supported = (type) => type === namespace || type === legacyNamespace
export function collectionsForType(type) {
  if (!supported(type)) throw Error('Unsupported project namespace')
  return ['thread', 'message', 'gitLink'].map((name) => type + '.' + name)
}
export function collectionsFor(space) {
  return collectionsForType(SpaceRef.parse(space).spaceType)
}
