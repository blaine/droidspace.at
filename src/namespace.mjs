import { SpaceRef, isValidNsid } from '@atproto/syntax'
import schema from './space.json' with { type: 'json' }

// A Space type is part of its identity. Never try another namespace on failure.
export const namespace = schema.id
// Experimental, outside the native project schema and its write grants.
export const linearCollection = 'at.droidspace.source.linear'
export const slackCollection = 'at.droidspace.source.slack'
export const notionCollection = 'at.droidspace.source.notion'
export const legacyNamespace = 'app.getbb.project'
export const supported = (type) => type === namespace || type === legacyNamespace
export function collectionsForType(type) {
  if (!supported(type)) throw Error('Unsupported project namespace')
  return ['thread', 'message', 'gitLink'].map((name) => type + '.' + name)
}
export function collectionsFor(space) {
  return collectionsForType(SpaceRef.parse(space).spaceType)
}

// Experimental project-local lens registry. These records are never selected
// as application data, even by a locally supplied mapping.
export const releaseCollection = 'at.droidspace.lens.release'
export const installationCollection = 'at.droidspace.lens.installation'
export const appRelease = 'at.droidspace.app.release'
export const appInstallation = 'at.droidspace.app.installation'
export const appReport = 'at.droidspace.app.report'
// What the owner keeps about a former writer, and what that person agreed to. See former.mjs.
// They start with the name of the Space type, which every version reserves.
export const formerNote = namespace + '.former'
export const formerList = namespace + '.formerList'
export const agreement = namespace + '.agreement'
const reserved = [
  'at.droidspace.app',
  'com.atproto',
  namespace,
  legacyNamespace,
  linearCollection,
  notionCollection,
  slackCollection,
  'at.droidspace.lens',
]
export function applicationCollection(name) {
  if (typeof name !== 'string' || !isValidNsid(name)) return false
  const lower = name.toLowerCase()
  return !reserved.some((prefix) => lower === prefix || lower.startsWith(prefix + '.'))
}
