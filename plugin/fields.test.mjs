// Whoever writes or picks something has to see where. bb takes the edge off every field,
// so each kind that the panel uses needs one of ours, wherever it stands.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import ts from 'typescript'

const sources = readdirSync(import.meta.dirname)
  .filter((name) => name.endsWith('.tsx'))
  .map((name) => [name, readFileSync(new URL(name, import.meta.url), 'utf8')])

// Every field in the panel's own code. An editable element of another kind counts too.
function fields() {
  const found = []
  for (const [name, code] of sources) {
    const file = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true)
    const visit = (node) => {
      if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
        const tag = node.tagName.getText()
        const attributes = Object.fromEntries(
          node.attributes.properties
            .filter(ts.isJsxAttribute)
            .map((a) => [a.name.getText(), a.initializer?.getText() ?? 'true']),
        )
        const role = attributes.role?.replaceAll('"', '')
        const editable =
          'contentEditable' in attributes || ['textbox', 'combobox'].includes(role)
        if (editable || ['input', 'select', 'textarea'].includes(tag)) {
          const { line } = file.getLineAndCharacterOfPosition(node.getStart())
          let label = node
          while (label && label.openingElement?.tagName.getText() !== 'label')
            label = label.parent
          const [, className = ''] =
            label?.openingElement.getText().match(/className="([^"]*)"/) ?? []
          found.push({
            at: `${name}:${line + 1}`,
            tag,
            attributes,
            ...(label && { label: className }),
          })
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(file)
  }
  return found
}
// jsdom doesn't know variables or mixes, so each of the two that count here is a colour of
// its own. The edge needs 3:1 in each theme of bb, measured in bb itself: with the muted
// colour alone it had 2.65 in Solarized dark on a grey message, and with this mix 3.24.
const mix = 'color-mix(in oklab,var(--foreground) 40%,var(--muted-foreground))'
const [edge, ground, other] = ['rgb(1, 2, 3)', 'rgb(4, 5, 6)', 'rgb(7, 8, 9)']
const colours = { background: ground }
// The style sheets, in the order in which the panel puts them together.
function styles() {
  const parts = {}
  for (const [, code] of sources)
    for (const [, name, css] of code.matchAll(/const (\w*[sS]tyles) = `([^`]*)`/g))
      parts[name] = css
  let css = parts.styles.replace(/\$\{(\w+)\}/g, (_, name) => parts[name])
  css = css.replaceAll(mix, edge)
  // From the inside out, because one can stand in for another.
  const variable = /var\(--([\w-]+)(?:,(?:[^()]|\([^()]*\))*)?\)/g
  while (css.includes('var('))
    css = css.replace(variable, (_, name) => colours[name] ?? other)
  return css
}

test('a long choice does not push the edges out of a narrow panel', () => {
  const { window } = new JSDOM(`<style>${styles()}</style><div class="ds-hub"><fieldset>`)
  const group = window.document.querySelector('fieldset')
  assert.match(window.getComputedStyle(group).minWidth, /^0(px)?$/)
})
test('every field of the panel has an edge and its own ground', () => {
  const all = fields()
  const kinds = new Set(all.map(({ tag }) => tag))
  assert.deepEqual([...kinds].sort(), ['input', 'select', 'textarea'])
  const css = styles()
  assert(!css.includes('${') && css.includes(edge))
  const places = {
    'the page': '',
    'a grey message': '<article class="ds-record user"></article>',
    'a dialog': '<dialog open></dialog>',
    'a first step': '<section class="ds-light"></section>',
    'an invitation': '<section class="ds-light"><div class="ds-pass"></div></section>',
  }
  for (const { at, tag, attributes } of all) {
    // The browser draws these itself.
    if (/checkbox|radio/.test(attributes.type)) continue
    assert.doesNotMatch(attributes.style ?? '', /border|background|outline|padding/i, at)
    for (const [place, html] of Object.entries(places)) {
      const { document } = new JSDOM(
        // As bb does.
        `<style>input,select,textarea{border:0 solid;padding:0;background-color:#0000}${css}</style><div class="ds-hub ds-page">${html}</div>`,
        { pretendToBeVisual: true },
      ).window
      const field = document.createElement(tag)
      if (attributes.type) field.setAttribute('type', attributes.type.replaceAll('"', ''))
      field.className = attributes.className?.replaceAll('"', '') ?? ''
      let inside = document.querySelector('.ds-hub')
      while (inside.firstElementChild) inside = inside.firstElementChild
      inside.append(field)
      const looks = document.defaultView.getComputedStyle(field)
      const where = `${at} in ${place}`
      assert.equal(looks.borderTopStyle, 'solid', where)
      assert.equal(looks.borderTopWidth, '1px', where)
      assert.equal(looks.borderTopColor, edge, where)
      assert.equal(looks.backgroundColor, ground, where)
      assert.match(looks.borderRadius, /^(8|10)px$/, where)
      assert.match(looks.paddingLeft, tag === 'select' ? /^10px$/ : /^12px$/, where)
    }
  }
})
// The words of a field stand above it with a gap, or beside it with one.
test('no label of the panel touches its field', () => {
  const labelled = fields().filter(({ label }) => label !== undefined)
  assert(labelled.length > 10)
  for (const { at, attributes, label } of labelled) {
    const html = `<div class="ds-hub"><label class="${label}"></label></div>`
    const { window } = new JSDOM(`<style>${styles()}</style>${html}`)
    const looks = window.getComputedStyle(window.document.querySelector('label'))
    const beside = attributes.type === '"checkbox"'
    assert.equal(looks.display, beside ? 'flex' : 'grid', at)
    assert(parseFloat(looks.getPropertyValue('gap')) >= 4, at)
  }
})
