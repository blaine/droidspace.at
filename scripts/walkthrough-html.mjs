// Self-contained, synthetic walkthroughs. Never export a live profile.
import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
const path = (name) => fileURLToPath(new URL('../' + name, import.meta.url))
const read = (name) => readFile(path(name), 'utf8')

export async function fingerprint() {
  const hash = createHash('sha256')
  const files = ['mcp/server.mjs']
  for (const dir of ['bin', 'src', 'web', 'web/ui']) {
    for (const entry of await readdir(path(dir), { withFileTypes: true }))
      if (entry.isFile()) files.push(dir + '/' + entry.name)
  }
  for (const file of files.sort()) {
    const bytes = await readFile(path(file))
    hash.update(JSON.stringify([file, bytes.length])).update(bytes)
  }
  return hash.digest('hex')
}

const imports = /^import [^]*? from .*\n/gm
export async function walkthroughHTML(before, after, disabled) {
  const snapshots = JSON.stringify(
    disabled ? [before, after, disabled] : [before, after],
  ).replaceAll('<', '\\u003c')
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>${disabled ? 'Ferry routes' : 'Juniper Ridge'} · Droidspace project memory</title>
<style>
${await read('web/ui/style.css')}
${await read('web/ui/explorer.css')}
#intro h1 {font-size:clamp(32px,4.5vw,56px);margin:12px 0}
#intro p {max-width:72ch;font-size:16px}
#intro strong {color:var(--accent)}
#choices {display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:18px}
#choices [aria-pressed=true] {background:var(--ink);color:var(--paper)}
#choices small {margin-inline-start:auto}
@media(max-width:550px){main.project{padding:18px 0}#choices small{margin:0}.card{padding:12px}}
</style>
<main class="project">
<section id="intro">
<strong>Droidspace &nbsp; / &nbsp; Offline demo · Synthetic project</strong>
${
  disabled
    ? `<h1>Where did the <em>ferry stops</em> go?</h1>
<p>Follow one offline map bug across a forum, a group chat and two code hosts. Compare three snapshots from the same reader. Try <b>ferry</b> or <b>index</b>, then open <b>Lenses</b> to see which mappings the owner selected.</p>`
    : `<h1>What happened on <em>Juniper Ridge?</em></h1>
<p>Two hikers reported the same fix. Compare their observations, follow the link to the team's decision or try searching for <b>reconnect</b>. Toggle the lens to see what the same reader can find.</p>`
}
</section>
<div id="choices" role="group" aria-label="Project snapshot">
${
  disabled
    ? `<button aria-pressed="false">No lenses</button>
<button aria-pressed="true">All four enabled</button>
<button aria-pressed="false">GitHub disabled</button>`
    : `<button aria-pressed="false">Without lens</button>
<button aria-pressed="true">With Field Notes</button>`
}
<small role="status"></small>
</div>
<div class="stack card" id="mount"></div>
<noscript>Enable JavaScript for this offline walkthrough.</noscript>
</main>
<script type="module">
${(await read('src/recall.mjs')).replaceAll('export ', '')}
${(await read('src/explore.mjs')).replace(imports, '').replaceAll('export ', '')}
${(await read('web/ui/explorer.js')).replace(imports, '')}
const snapshots = ${snapshots}
const mount = document.querySelector('#mount')
const switches = [...document.querySelectorAll('#choices button')]
function show(index) {
  const terms = mount.querySelector('input[type=search]')?.value ?? ${disabled ? "'ferry'" : "'restored the trail map'"}
  const snapshot = snapshots[index]
  switches.forEach((el,i) => el.setAttribute('aria-pressed', String(index === i)))
  document.querySelector('#choices small').textContent = snapshot.resources.length + ' resources · Same Space and reader'
  mount.replaceChildren(renderExplorer(snapshot))
  const search = mount.querySelector('input[type=search]')
  search.value = terms
  search.dispatchEvent(new Event('input'))
}
switches.forEach((el,i) => el.onclick = () => show(i))
show(1)
</script></html>`
}
