import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { reconstruct } from '../src/model.mjs'

const asset = (name) => readFileSync(new URL('../web/ui/' + name, import.meta.url), 'utf8')
const html = asset('index.html')
const css = asset('style.css')

test('console shell preserves unique mount points and accessible feedback', () => {
  const ids = Array.from(html.matchAll(/\bid="([^"]+)"/g), (match) => match[1])
  assert.equal(new Set(ids).size, ids.length)
  for (const id of ['actions', 'intro', 'view', 'alerts', 'progress'])
    assert.ok(ids.includes(id), id)
  assert.match(html, /<section id="view" aria-label="[^"]+" tabindex="-1">/)
  assert.match(html, /id="alerts" role="alert" aria-atomic="true"/)
  assert.match(html, /id="progress" role="status" aria-atomic="true"/)
  assert.match(html, /<dialog aria-labelledby="review-title">/)
  assert.match(html, /<noscript>[\s\S]*Enable JavaScript/)
})

test('welcome explains all entry paths without changing invitation fragments', () => {
  const intro = html.split('id="intro">')[1].split('<section id="view"')[0]
  assert.match(intro, /<details>\s*<summary>[^<]+<\/summary>/)
  for (const choice of ['Create', 'Manage', 'Join']) assert.ok(intro.includes(choice))
  assert.match(intro, /personal data server/i)
  assert.doesNotMatch(intro, /<a\b|<form\b/)
  for (const [svg] of html.matchAll(/<svg\b[^>]*>/g))
    assert.match(svg, /aria-hidden="true"/)
  const repo = 'https://github.com/blaine/droidspace.at'
  const landing = html.split('<template id="landing">')[1].split('</template>')[0]
  const [link] = landing.match(/<a\b[^>]*>[^<]*GitHub/) ?? []
  assert.ok(link?.includes(`href="${repo}"`))
  assert.ok(link.includes('rel="noreferrer"'))
  assert.doesNotMatch(
    html.replace(`href="${repo}"`, ''),
    /(?:src|href)="(?!\/app\.js"|\/style\.css"|data:,"|#)/,
  )
  assert.doesNotMatch(css, /@import|url\(/i)
})

test('the homepage examples reconstruct as a message in Mira’s project thread', () => {
  const sample = html.split('<div class="record-pair">')[1].split('</details>')[0]
  const [thread, prompt] = Array.from(sample.matchAll(/<code>(.*?)<\/code>/gs), (match) =>
    JSON.parse(match[1]),
  )
  assert.ok(html.includes('“' + prompt.text + '”'))
  const repo = 'did:web:mira.example.org'
  const { gaps } = reconstruct({
    space: 'at:space/did:web:team.example.org/at.droidspace.project/chat',
    records: [
      { repo, collection: thread.$type, rkey: 'reconnect', value: thread },
      { repo, collection: prompt.$type, rkey: 'prompt', value: prompt },
    ],
  })
  assert.deepEqual(gaps, [])
})

function luminance(hex) {
  if (hex.length === 3) hex = hex.replace(/./g, '$&$&')
  return hex.match(/../g).reduce((sum, byte, i) => {
    const c = parseInt(byte, 16) / 255
    const linear = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    return sum + linear * [0.2126, 0.7152, 0.0722][i]
  }, 0)
}

test('light and dark palettes retain readable text and visible control edges', () => {
  const roots = [...css.matchAll(/:root\s*\{([^}]+)\}/g)]
  assert.equal(roots.length, 2)
  for (const [, block] of roots) {
    const palette = Object.fromEntries(
      Array.from(block.matchAll(/--(\w+):\s*#([\da-f]{3,6});/gi), ([, key, hex]) => [
        key,
        luminance(hex),
      ]),
    )
    for (const bg of ['paper', 'surface']) {
      for (const fg of ['ink', 'mute', 'accent', 'control']) {
        const [a, b] = [palette[bg], palette[fg]]
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
        assert.ok(ratio >= (fg === 'control' ? 3 : 4.5), fg + ' on ' + bg + ' ' + ratio)
      }
    }
  }
})
