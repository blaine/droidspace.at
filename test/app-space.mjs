import { dispatch } from '../src/dispatch.mjs'
import { profileTarget } from '../src/profile.mjs'
import { collection, everything, issue, mapping, reference } from './limited.mjs'
import { withProject } from './trail-network.mjs'

// A Space with an app of bob's that shares issues, and a sign-in for each purpose.
export const withApp = (run, document = mapping()) =>
  withProject(async (lab) => {
    const { space, people, settle } = lab
    const as = async (person, role, wrap = undefined, fetches = undefined) => {
      const account = await lab.signIn(person, role, wrap, fetches)
      const { scope } = { ...profileTarget(space, role), ...fetches }
      const session = { role, scope, space, identifier: account.did, profile: 'test' }
      const run = (args, input, by = account) =>
        dispatch(args, by, session, {
          input: async () => (typeof input === 'string' ? input : JSON.stringify(input)),
          lenses: async () => [],
        })
      const approve = async (args, input, by = account) => {
        const { approval } = await run(args, input)
        const result = await run([...args, '--approve', approval], input, by)
        await settle()
        return result
      }
      return { account, run, approve }
    }
    const { alice, bob } = people
    const provider = await as(bob, 'provider')
    const manager = await as(alice, 'manager')
    const names = { app: 'org.example.tracker.app', name: 'Tracker', summary: 'Issues.' }
    const lens = (await provider.approve(['catalog', 'publish'], document)).ref
    const choices = [everything, reference]
    const offer = { ...names, version: 1, choices }
    const { ref } = await provider.approve(['apps', 'offer', lens.rkey], offer)
    const install = (choice) =>
      manager.approve(['apps', 'install', bob.did, ref.rkey, choice])
    await install('everything')
    const worker = await as(bob, 'worker:' + collection)
    const reader = await as(people.carol, 'reader')
    const installation = async () =>
      (await reader.run(['apps', 'list'])).installations[0].cid
    const capture = async (record, by = undefined) =>
      (await worker.approve(['apps', 'capture', await installation()], record, by)).ref
    const taker = await as(bob, 'withdraw:' + collection)
    const items = async () =>
      (await reader.run(['memory', '--all'])).items.filter(
        (i) => i.ref.collection === collection,
      )
    const parts = { lab, as, provider, manager, install, worker, reader, taker }
    return await run({ ...parts, installation, capture, items })
  })
export const version = (n, change = {}) =>
  issue({
    title: 'Marigold plan ' + n,
    updatedAt: `2026-01-0${n}T00:00:00Z`,
    reviews: [],
    bodies: [{ id: 'b1', text: `Marigold budget draft ${n}.`, authorId: 'U_ada' }],
    ...change,
  })
