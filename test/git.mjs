import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const timestamp = (i) => new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString()

// Use only disposable Git plumbing, with fixed author, content and dates.
export async function withFix(read) {
  const cwd = mkdtempSync(join(tmpdir(), 'project-fixture-'))
  try {
    const env = {
      PATH: process.env.PATH,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
    }
    for (const role of ['AUTHOR', 'COMMITTER']) {
      env['GIT_' + role + '_NAME'] = 'Bob'
      env['GIT_' + role + '_EMAIL'] = 'bob@example.invalid'
      env['GIT_' + role + '_DATE'] = timestamp(7)
    }
    function git(args, input) {
      return execFileSync('git', args, { cwd, env, input, encoding: 'utf8' }).trim()
    }
    git(['init', '--quiet', '--object-format=sha1'])
    function commit(code, subject, parent) {
      const blob = git(['hash-object', '-w', '--stdin'], code)
      const tree = git(['mktree'], '100644 blob ' + blob + '\twatch.mjs\n')
      return git(['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', subject])
    }
    const start =
      "export function watch(socket, refreshSnapshot) {\n  socket.on('change', refreshSnapshot)\n"
    const base = commit(start + '}\n', 'Watch change notifications')
    const oid = commit(
      start + "  socket.on('reconnect', refreshSnapshot)\n}\n",
      'Refresh the snapshot on reconnect after missed notifications',
      base,
    )
    git(['update-ref', 'HEAD', oid])
    return await read(cwd, oid)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}
