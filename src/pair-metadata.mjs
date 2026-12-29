import { loginTarget } from './profile.mjs'
import { namespace } from './namespace.mjs'
import { SpaceRef } from '@atproto/syntax'

// Shared by the remote client and console discovery endpoint. The URL
// encodes a project and access level. It contains no pairing credentials.
export function pairMetadata(origin, space, role) {
  if (
    new URL(origin).origin !== origin ||
    !origin.startsWith('https://') ||
    typeof space !== 'string' ||
    space.length > 1024 ||
    !['reader', 'writer', 'owner'].includes(role) ||
    (role === 'owner' && SpaceRef.parse(space).spaceType !== namespace)
  )
    throw Error('Invalid pairing configuration')
  // A server compares each scope that bb asks for with these, letter by letter. An older bb
  // asks for the earlier one, and its sign-ins go on with that.
  const scopes = [{ before: true }, {}].flatMap((version) =>
    loginTarget(space, role, version).scope.split(' '),
  )
  const id = Buffer.from(JSON.stringify([space, role])).toString('base64url')
  return {
    client_id: origin + '/pair/client/' + id + '.json',
    client_name: role === 'owner' ? 'Droidspace for bb · Space owner' : 'Droidspace for bb',
    client_uri: origin + '/',
    redirect_uris: [origin + '/pair/callback'],
    application_type: 'web',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    dpop_bound_access_tokens: true,
    scope: [...new Set(scopes)].join(' '),
  }
}
