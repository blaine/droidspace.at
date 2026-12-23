// Only produce a command from canonical, server-verified values. There is no
// credential or grant in this payload. The bb user authorizes a new session.
export function handoff({ identifier, space, role }, members, service, profile) {
  const self = members.find((m) => m.did === identifier)
  if (!self?.read) return null
  const access = self.write && role !== 'reader' ? 'writer' : 'reader'
  // Keep these unquoted arguments safe even when pasted into a terminal.
  if (
    !/^https:\/\/[a-z0-9.-]+$/.test(service) ||
    !/^at:space\/did:[a-z0-9._:%-]+\/(?:at\.droidspace|app\.getbb)\.project\/[a-z0-9._:-]+$/i.test(space) ||
    !/^bb-[0-9a-f]{12}$/.test(profile)
  )
    return null
  return {
    access,
    login:
      'node bin/droidspace.mjs login ' +
      service +
      ' ' +
      space +
      ' ' +
      access +
      ' --profile ' +
      profile,
    doctor: 'node bin/droidspace.mjs doctor --profile ' + profile,
    connection: { profile, identifier, space },
  }
}
