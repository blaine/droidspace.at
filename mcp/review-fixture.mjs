// Separate child entry point for a test, as fixture.mjs is. One app record.
import { reviewed, serveRows } from '../test/review.mjs'
import { serve } from './server.mjs'

const did = 'did:web:author.example.org'
const space = 'at:space/' + did + '/at.droidspace.project/example'
const rows = await reviewed(space, did, did)
await serve(
  process.argv.slice(2),
  async (profile) => ({ profile, identifier: did, space }),
  async () => ({
    did,
    open: () => ({
      snapshotWithCollections: async (schemas, discover) => ({
        members: [{ did, read: true, write: true }],
        result: { snapshot: { space, records: [] }, revisions: new Map() },
        additional: serveRows(rows, schemas, discover),
        invalid: 0,
      }),
    }),
    close() {},
  }),
)
