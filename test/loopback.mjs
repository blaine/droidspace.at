// The test network's account servers and directory accept open sign-up and
// listen on every interface by default. Keep them on this machine.
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const listen = Server.prototype.listen
Server.prototype.listen = function (...args) {
  const [first, second] = args
  if (first !== null && typeof first === 'object') {
    if (first.port !== undefined && !first.host && !first.path && first.fd === undefined)
      args[0] = { ...first, host: '127.0.0.1' }
  } else if (typeof first === 'function' || first === undefined || first === null)
    args.splice(0, typeof first === 'function' ? 0 : 1, 0, '127.0.0.1')
  else if (/^\d+$/.test(first) && typeof second !== 'string')
    args.splice(1, second === undefined || second === null ? 1 : 0, '127.0.0.1')
  return listen.apply(this, args)
}

// Each account server also makes two folders straight in the temporary folder, and
// never removes them. The one for blobs stays empty if nobody uploads any. So this
// process gets a temporary folder of its own, and removes that one only.
const folder = mkdtempSync(join(tmpdir(), 'droidspace-test-'))
process.env.TMPDIR = folder
process.on('exit', () => rmSync(folder, { recursive: true, force: true, maxRetries: 3 }))
// A signal ends the process without that. Handling signals here could stop Ctrl+C from
// working, because signal-exit, which we load too, leaves them to any other handler.
// Instead, a shell in a session of its own waits until this process is gone.
const wait = 'read -r _; rm -rf -- "$1"'
const cleaner = spawn('/bin/sh', ['-c', wait, 'sh', folder], {
  detached: true,
  stdio: ['pipe', 'ignore', 'ignore'],
})
cleaner.unref()
cleaner.stdin.unref()
