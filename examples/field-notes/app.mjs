// A synthetic mapping team's field log. Only the publisher runs this module.
// The reader receives a JSON lens and the ordinary Space record.
export const collection = 'org.example.fieldnotes.survey'

export function record(target) {
  const { space, repo, collection: type, rkey, cid } = target
  return {
    $type: collection,
    format: 'survey/1',
    trip: {
      name: 'Offline trail maps on Juniper Ridge',
      leader: 'team-sage',
      revision: 'round-1',
    },
    stops: [
      {
        tag: 'switchback',
        note: 'The ridge had no signal. Our cached route still showed the closed bridge.',
        observer: 'jo',
      },
      {
        tag: 'saddle',
        note: 'One refresh restored the trail map on reconnect.',
        observer: 'jo',
      },
      {
        tag: 'lookout',
        note: 'One refresh restored the trail map on reconnect.',
        observer: 'sol',
      },
    ],
    tests: [{ decision: { space, repo, collection: type, rkey, cid } }],
    telemetry: { gpsFixes: 28, batteryPercent: 73 },
  }
}

// Caller supplies the application's authenticated SpaceClient and a reviewed
// decision reference. No Droidspace imports, connector grants or reader hooks.
export async function publish(client, rkey, target) {
  if (client.uri.toString() !== target.space) throw Error('Wrong project')
  const { body } = await client.createRecord(record(target), rkey)
  return {
    space: target.space,
    repo: client.did,
    collection,
    rkey,
    cid: body.cid.toString(),
  }
}
