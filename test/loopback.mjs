// The test network's account servers and directory accept open sign-up and
// listen on every interface by default. Keep them on this machine.
import { Server } from 'node:net'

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
