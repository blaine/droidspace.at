#!/usr/bin/env node
import manifest from './package.json' with { type: 'json' }
import { run } from './src/app.mjs'
import { InputError } from './src/check.mjs'
import { port } from './src/port.mjs'
import * as source from './src/source.mjs'
import { openStore } from './src/store.mjs'

const help = `${manifest.name}
  inspect SOURCE PRESET ITEM                    Print one record. Writes nothing
  --profile PROVIDER publish                    Publish the lens
  --profile PROVIDER offer SOURCE               Offer this app to the Space's owner
  --profile WORKER share SOURCE INSTALLATION ITEM [--message ID]
                                                Share one item, also a withdrawn one
  --profile WORKER connect SOURCE INSTALLATION [--every HOURS]
                                                Consent to share all items by sync
  --profile WORKER sync [--full]                Share up to 20 new or changed items
  --profile WORKER status                       Show local progress, works offline
  --profile WORKER disconnect                   Tell readers, then end the consent
publish, offer, share and connect only show a preview. Review it, then repeat the
command with --approve and the approval from the preview.
Give connect the hours between two syncs if they are more than a day apart.
Set DROIDSPACE_CLI to the droidspace command if it is not on PATH.`

try {
  const args = process.argv.slice(2)
  const profile = args[0] === '--profile' ? args.splice(0, 2)[1] : undefined
  if (!args.length || ['help', '--help', '-h'].includes(args[0])) console.log(help)
  else {
    const now = () => new Date().toISOString()
    const context = { call: port(profile), store: openStore(profile), source, now }
    const result = await run(args, context)
    console.log(JSON.stringify(result, null, process.stdout.isTTY ? 2 : 0))
    if (result.warning || (args[0] === 'sync' && result.failed.length)) process.exitCode = 1
  }
} catch (e) {
  console.error(e instanceof InputError ? e.message : 'Unexpected failure. ' + e.message)
  process.exitCode = 1
}
