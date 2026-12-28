import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkDraft } from '../src/draft.mjs'
import { dispatch, manual, statusOf } from '../src/dispatch.mjs'
import { help as evidenceHelp } from '../src/evidence.mjs'
import { handoffHelp } from '../src/handoff.mjs'
import { walkthrough } from '../scripts/demo-trail.mjs'

const id = (start) => 'dsc1_' + start.padEnd(64, '0')
const [vent, water, frost, shade, hidden, gone] = [
  ...['a1', 'b2', 'c3', 'd4', 'e5', 'f6'].map(id),
]
const passages = new Map([
  [vent, { text: 'Open the vents at 24 degrees. Seedlings near the door wilt first.' }],
  [water, { text: 'Water before nine. The tank doesn’t refill until the evening.' }],
  [frost, { text: 'Two trays froze in April,\nso the heater stays until May.' }],
  [shade, { text: 'Seven trays were already pale when the cloth went up.' }],
  [hidden, { heldBack: { fields: ['comment'], choice: 'narrow' } }],
])
const check = (text) => checkDraft(text, passages)
const found = (text) =>
  check(text).problems.map(({ problem, citation, quotation }) => [
    problem,
    citation ?? quotation,
  ])
const clear = (text, quotations) => {
  const { problems, checked, unchecked } = check(text)
  assert.deepEqual(problems, [], text)
  assert.deepEqual([checked.quotations, unchecked.total], [quotations, 0], text)
}
const wrong = (text, ...quotations) =>
  assert.deepEqual(
    found(text),
    quotations.map((q) => ['words-not-found', q]),
    text,
  )
// Neither right nor wrong.
const open = (text, total = 1) => {
  const { problems, checked, unchecked } = check(text)
  assert.deepEqual(problems, [], text)
  assert.deepEqual([checked.quotations, unchecked.total], [0, total], text)
}

test('a quotation is compared with the citation right after it', () => {
  clear(`Nell: "Open the vents at 24 degrees." [${vent}]`, 1)
  clear(`Nell: "Open the vents at 24 degrees" [${vent}].`, 1)
  clear(`Nell ("seedlings near the door wilt first") (${vent})`, 1)
  clear(`"Water before nine" (revision of 3 March) [${water}]`, 1)
  clear(`"Water before nine" (Nell, ${water})`, 1)
  clear(`"Water before nine." \`${water}\``, 1)
  clear(`"Water before nine", ${water}`, 1)
  wrong(`"Open the vents at 26 degrees." [${vent}]`, 'Open the vents at 26 degrees.')
  // The words are in the record, but in another passage than the one cited.
  wrong(`"Water before nine." [${vent}]. The log is [${water}].`, 'Water before nine.')
  const [problem] = check(`One.\n\n"Water at nine." [${water}]`).problems
  assert.equal(problem.line, 3)
  assert.deepEqual(problem.citations, [{ citation: water, text: passages.get(water).text }])
})

test('a missing word counts, and the start or end of a word does not', () => {
  wrong(
    `"trays were already pale" [${shade}] "seven were already pale" [${shade}]`,
    'seven were already pale',
  )
  wrong(`"Even trays were already pale" [${shade}]`, 'Even trays were already pale')
  wrong(`"when the cloth went u" [${shade}]`, 'when the cloth went u')
  wrong(`"Water before nine; the tank" [${water}]`, 'Water before nine; the tank')
})

test('case, spacing, quote marks and closing punctuation do not count', () => {
  clear(`“THE TANK doesn't  refill until the evening!” [${water}]`, 1)
  clear(`"Two trays froze in April, so the heater\nstays until May" [${frost}]`, 1)
  clear(`‘The tank doesn’t refill’ [${water}] and 'before nine' [${water}]`, 2)
  clear(`«Water before nine» [${water}]`, 1)
  clear(`"Water **before** nine" [${water}]`, 1)
})

test('words left out on purpose have to be marked', () => {
  clear(`"Open the vents … wilt first." [${vent}]`, 1)
  clear(`"Open the vents [...] near the door" [${vent}]`, 1)
  clear(`"[S]eedlings near the door wilt" [${vent}]`, 1)
  clear(`"The tank [outside] doesn't refill" [${water}]`, 1)
  // Marked, but in another order.
  wrong(`"wilt first ... Open the vents" [${vent}]`, 'wilt first ... Open the vents')
})

test('labels stand for the citations in a source list', () => {
  const sources = `\n\n**Sources**\n- C1 0a1b2c3 "Open them earlier"\n- V-1 ${vent}\n- W ${water}\n`
  clear(`"Water before nine." [W]` + sources.replace(/- C1.*\n/, ''), 1)
  // Either label may hold it.
  clear(`"Water before nine." [V-1, W]` + sources.replace(/- C1.*\n/, ''), 1)
  clear(`"Water before nine." [V-1] [W]` + sources.replace(/- C1.*\n/, ''), 1)
  wrong(`"Water before ten." [V-1, W]` + sources, 'Water before ten.')
  // C1 is a commit, so both quotations are left alone.
  open(`The code says "at 30 degrees" [C1, vents.mjs:5].` + sources, 2)
  for (const list of [
    `[V-1]: ${vent}`,
    `V-1 = ${vent}`,
    `1. **V-1**: \`${vent}\``,
    `| V-1 | ${vent} |`,
    `V-1 — Nell's comment, ${vent}`,
    `Sources: W ${water}; V-1 ${vent}`,
  ]) {
    clear(`"Open the vents" [V-1]\n\n${list}`, 1)
    wrong(`"Shut the vents" [V-1]\n\n${list}`, 'Shut the vents')
  }
  clear(`"Open the vents"[^1]\n\n[^1]: ${vent}`, 1)
  clear(`"Open the vents" [1]\n\n1. ${vent}\n2. ${water}`, 1)
})

test('a number or a letter can stand for a citation', () => {
  for (const list of [
    `[3] ${vent}\n[4] ${water}`,
    `3. ${vent}\n4. ${water}`,
    `3) Nell's comment, ${vent}\n4) ${water}`,
    `[3] Nell's comment in the log\n    ${vent}\n[4] ${water}`,
    `| 3 | Nell | ${vent} |\n| 4 | Amir | ${water} |`,
    `Sources: [3] ${vent}, [4] ${water}`,
  ])
    for (const [text, name] of [
      [list, '3'],
      [list.replaceAll('3', 'q').replaceAll('4', 'r'), 'q'],
    ]) {
      if (name === 'q' && /^q[.)]/.test(text)) continue
      clear(`"Open the vents at 24 degrees" [${name}].\n\n${text}`, 1)
      wrong(
        `"Open the vents at degrees" [${name}].\n\n${text}`,
        'Open the vents at degrees',
      )
    }
  // An entry can name what it cites, which is a quotation too.
  clear(`"Open the vents" [3]\n\n[3] "Seedlings near the door", Nell: ${vent}`, 2)
  const list = `\n\n[1] ${vent}\n[2] ${water}, ${frost}\n[3] ${shade}`
  clear(`"stays until May" [2], "were already pale" [1, 3], "before nine" [1-3]` + list, 3)
  wrong(`"until May" [1, 3]` + list, 'until May')
  clear(`"Open the vents" (1) and "before nine" (q)\n\n1 = ${vent}\nq = ${water}`, 2)
})

// The words of one passage, each cited in a way that can be followed, or that can't.
const words = '"Water before nine"'
const never = '"Shut every window"'
// The reference is sure, so the check has to tell right from wrong.
const follows = (reference, list, from = words) => {
  clear(`${from} ${reference}.\n\n${list}`, 1)
  wrong(`${never} ${reference}.\n\n${list}`, 'Shut every window')
}
// The words are there, but maybe not where the reference leads. That is no fault.
const unsure = (reference, list, from = words) => {
  const { problems, checked, unchecked } = check(`${from} ${reference}.\n\n${list}`)
  const text = `${from} ${reference}\n${list}`
  assert.deepEqual(problems, [], text)
  assert.deepEqual([checked.quotations, unchecked.unfollowed], [0, 1], text)
}

test('any citation in one entry of a list may hold the words', () => {
  const between = [' and ', ', ', '; ', ' + ', ' ', '\n  ', ' / ', ' or ', ' & ', ', and ']
  between.push(' — ', ' (reply: ', ', then ', ' plus ', '; see also ', ' · ', ' → ', '<br>')
  between.push(
    ", Amir's reply ",
    ', comment 3 ',
    ' as well as ',
    '\n  - ',
    '\n  - reply 2: ',
  )
  between.push('\n  - Amir, ', '\n\n  Later: ', '. Corrected in ')
  for (const [reference, start] of [
    ['[x]', '- [x] '],
    ['[1]', '1. '],
    ['[1]', '[1] '],
    ['[V-1]', 'V-1: '],
    ['[V-1]', "- V-1 — Nell's comment, "],
    ['[^1]', '[^1]: '],
  ])
    for (const and of between) {
      follows(reference, start + vent + and + water)
      follows(reference, `${start}${vent}${and}${water}\n`)
    }
  for (const and of [', ', ' and ', ' | ', '<br>'])
    follows('[x]', `| Name | Source |\n|---|---|\n| x | ${vent}${and}${water} |`)
  follows(
    '[1]',
    `1. The issue\n   - the ask: ${vent}\n   - the reply: ${water}\n2. ${shade}`,
  )
  follows('[1]', `### 1. The issue\n${vent}\n\n${water}\n\n### 2. The log\n${shade}`)
  follows('[x]', `### [x]\n\n- ${vent}\n- ${water}\n`)
  // Two lists that both count from 1.
  follows('[1]', `Issue\n1. ${vent}\n\nReview\n1. ${water}`)
  // The next entry is another source.
  for (const list of [
    `[x] ${vent}\n[y] ${water}`,
    `Sources: [x] ${vent}, [y] ${water}`,
    `- x: ${vent}\n- y: ${water}`,
    `| x | ${vent} |\n| y | ${water} |`,
    `- [x] The issue\n  - ${vent}\n- [y] The log\n  - ${water}`,
    `### [x]\n${vent}\n\n### [y]\n${water}`,
  ])
    wrong(`${words} [x].\n\n${list}`, 'Water before nine')
})

test('a citation that may belong to an entry makes it unsure, not wrong', () => {
  unsure('[x]', `- [x] ${vent}\n- Amir's reply ${water}\n- [y] ${shade}`)
  unsure('[1]', `[1] ${vent}\n\nAnd the log: ${water}`)
  unsure(`[${vent}] and [${water}]`, '')
  unsure(`[${vent}], also ${water}`, '')
  unsure('[1] and [2]', `[1] ${vent}\n[2] ${water}`)
  // Words that no citation here has are wrong all the same.
  wrong(`${never} [1]\n\n[1] ${vent}\n\nAnd the log: ${water}`, 'Shut every window')
})

test('a range stands for everything in it', () => {
  const list = `[1] ${vent}\n[2] ${water}\n[3] ${shade}`
  for (const dash of ['-', '–', '—', '‑', '−', ' - ', ' – ', '..', '...', '…', ' to '])
    follows(`[1${dash}3]`, list)
  for (const reference of [
    '[1]-[3]',
    '[1]–[3]',
    '[1] – [3]',
    '[1] to [3]',
    '(1–3)',
    '(1-3)',
  ])
    follows(reference, list)
  for (const reference of ['[3, 1-2]', '[1–2, 3]', '[1-2], [3]', '[1–2][3]'])
    follows(reference, list)
  const letters = `[a] ${vent}\n[b] ${water}\n[c] ${shade}`
  for (const reference of ['[a-c]', '[a–c]', '[a]–[c]', '(a–c)'])
    follows(reference, letters)
  const names = `- V-1: ${vent}\n- V-2: ${water}\n- V-3: ${shade}`
  for (const reference of [
    '[V-1–V-3]',
    '[V-1 to V-3]',
    '[V-1..V-3]',
    '[V-1–3]',
    '(V-1–V-3)',
  ])
    follows(reference, names)
  // The list has no 4, so nobody knows what it would hold.
  for (const text of [words, never])
    for (const reference of ['[3-4]', '[3]–[4]', '[3–1]', '[1-99]', '[C1-C3]', '[c–d]'])
      unsure(reference, list, text)
  // A name with a dash in it is no range.
  follows('[2-1]', `[1] ${vent}\n[2] ${shade}\n[2-1] ${water}`)
})

test('a reference in another form is followed, or said to be open', () => {
  const list = `[1] ${vent}\n[2] ${water}\n[3] ${shade}`
  for (const reference of [
    '[#2]',
    '[ref 2]',
    '[2, p. 7]',
    '[2: Nell]',
    '[[2]]',
    '(see [2])',
  ])
    follows(reference, list)
  for (const reference of ['(source 2)', '(sources 1–3)', '<sup>2</sup>', '²', '【2】'])
    follows(reference, list)
  follows('[2](#sources)', list)
  follows('[1/2]', list)
  follows(`[2, ${vent.slice(0, 12)}…]`, `${list}\n`)
  for (const text of [words, never])
    for (const reference of [
      '[7]',
      '[2a]',
      '[S2]',
      '(source 7)',
      '⁷',
      '<sup>7</sup>',
      '【7】',
    ])
      unsure(reference, list, text)
  // Also in front of a quotation.
  const { unchecked } = check(`[7]: ${never}\n\n${list}`)
  assert.deepEqual([unchecked.total, unchecked.unfollowed], [1, 1])
  const { problems } = check(`[${water}] and [${vent}]: ${words}`)
  assert.deepEqual(problems, [])
})

test('words that another cited passage has exactly are no slip', () => {
  const twins = new Map([
    [vent, { text: 'Seedlings near the door wilt first in June.' }],
    [water, { text: 'Seedlings near a door wilt first in June.' }],
  ])
  const text = `"Seedlings near a door wilt first in June," Nell wrote [${vent}].\n\nLater: ${water}`
  assert.deepEqual(checkDraft(text, twins).problems, [])
  assert.equal(checkDraft(text, twins).unchecked.total, 1)
})

// Every way to cite, with every separator, for two and three quotations on one line.
function* lines(arrows) {
  const texts = [
    ['Seedlings near the door wilt first', vent],
    ['Two trays froze in April', frost],
    ['Seven trays were already pale', shade],
  ]
  const forms = {
    '[citation]': (i) => `[${texts[i][1]}]`,
    '(citation)': (i) => `(${texts[i][1]})`,
    '`citation`': (i) => `\`${texts[i][1]}\``,
    citation: (i) => texts[i][1],
    '[1]': (i) => `[${i + 1}]`,
    '[a]': (i) => `[${'abc'[i]}]`,
    '[V-1]': (i) => `[V-${i + 1}]`,
    '[^1]': (i) => `[^${i + 1}]`,
    '(1)': (i) => `(${i + 1})`,
    '【1】': (i) => `【${i + 1}】`,
  }
  const lists = {
    '[1]': (i) => `[${i + 1}] `,
    '(1)': (i) => `${i + 1} = `,
    '[^1]': (i) => `[^${i + 1}]: `,
    '【1】': (i) => `${i + 1}. `,
    '[a]': (i) => `[${'abc'[i]}] `,
    '[V-1]': (i) => `- V-${i + 1}: `,
  }
  const marks = [(q) => `"${q}"`, (q) => `“${q}”`, (q) => `"${q}."`, (q) => `'${q}'`]
  const orders = {
    after: [' ', ', ', ' (3 March) ', ': ', ' — '].map((gap) => (q, r) => q + gap + r),
    before: [': ', ' ', ' says ', ' says: ', ', ', ' — ', ', Nell said ', ' has '].map(
      (gap) => (q, r) => r + gap + q,
    ),
  }
  if (arrows)
    for (const order in orders)
      orders[order] = arrows.map(
        (a) => (q, r) => (order === 'after' ? q + a + r : r + a + q),
      )
  const between = ['; ', '. ', ', ', ' ', ' and ', ', and ', ' | ', ' — ', '\n', '. Then ']
  between.push('; but ', ' / ')
  for (const [form, cite] of Object.entries(forms))
    for (const [order, pairs] of Object.entries(orders))
      for (const pair of pairs)
        for (const mark of marks)
          for (const separator of between)
            for (const count of [2, 3]) {
              const list = lists[form]
              const all = texts.slice(0, count)
              const write = (words) =>
                words.map((w, i) => pair(mark(w), cite(i))).join(separator) +
                (list ? '\n\n' + texts.map(([, c], i) => list(i) + c).join('\n') : '')
              yield { form, order, write, words: all.map(([w]) => w) }
            }
}

test('no exact quotation is called wrong, however the line is written', () => {
  const alarms = []
  let total = 0
  for (const { write, words } of lines()) {
    total++
    const text = write(words)
    if (check(text).problems.length) alarms.push(text)
  }
  assert.equal(total, 10 * 13 * 4 * 12 * 2)
  assert.deepEqual([alarms.length, alarms.slice(0, 5)], [0, []])
})

test('a dropped word is still found in the common styles', () => {
  const missed = []
  let [total, caught, open] = [0, 0, 0]
  for (const { form, order, write, words } of lines())
    for (const [i, quoted] of words.entries()) {
      const slip = quoted.split(' ').toSpliced(1, 1).join(' ')
      const text = write(words.with(i, slip))
      const { problems, unchecked } = check(text)
      total++
      const named = problems.map((p) => p.quotation.replace(/\.$/, ''))
      // It never blames another quotation.
      assert.deepEqual(
        named.filter((q) => q !== slip),
        [],
        text,
      )
      if (named.length) caught++
      else if (unchecked.unfollowed) open++
      else missed.push([form, order, text])
    }
  // Those that are not found are marked, or counted at least.
  assert(caught / total > 0.9, `${caught} of ${total}, ${open} marked`)
  assert(missed.length / total < 0.02, `${missed.length} ${JSON.stringify(missed[0])}`)
})

test('an arrow leads from search words to a result, so it links nothing', () => {
  const arrows = [' → ', ' ⇒ ', ' ⟶ ', ' -> ', ' => ', '→']
  const searched = ['when can I get in', 'heater May', 'why are they so pale']
  const failed = []
  let [total, caught] = [0, 0]
  for (const { write, words } of lines(arrows)) {
    total++
    for (const text of [write(words), write(searched.slice(0, words.length))])
      if (check(text).problems.length) failed.push(text)
    // A slip in a real quotation can still be found, as in any text near a citation.
    const slip = words[0].split(' ').toSpliced(1, 1).join(' ')
    const { problems } = check(write(words.with(0, slip)))
    if (problems.some((p) => p.quotation.replace(/\.$/, '') !== slip)) failed.push(slip)
    if (problems.length) caught++
  }
  assert.equal(total, 10 * 2 * 6 * 4 * 12 * 2)
  assert.deepEqual([failed.length, failed.slice(0, 5)], [0, []])
  assert(caught / total > 0.5, `${caught} of ${total}`)
  const list = `1. searched "when can I get in" → ${vent}\n2. searched "warm water" → ${frost}`
  const { outcome, unchecked } = check(list)
  assert.deepEqual([outcome, unchecked.total, unchecked.unfollowed], ['no-problems', 2, 0])
  clear(`1. opened "Open the vents" → ${vent}`, 1)
})

test('a reference before the words belongs to them', () => {
  for (const text of [
    `[${vent}]: "Open the vents"; [${water}]: "Water before nine"`,
    `[${vent}] says "Open the vents", [${water}] says "Water before nine"`,
    `The issue "Vents" has two. [${vent}]: "Open the vents"; [${water}]: "before nine"`,
    `[${vent}], Nell wrote "Open the vents"; [${water}], Amir wrote "before nine"`,
  ])
    assert.deepEqual(found(text), [], text)
  wrong(`[${vent}]: "Shut the vents"; [${water}]: "Water before nine"`, 'Shut the vents')
  // Here the citations clearly come after the words, and they were swapped.
  for (const and of ['; ', '. ', ', ', ' and ', ' '])
    wrong(
      `"Open the vents" [${water}]${and}"Water before nine" [${vent}]`,
      'Open the vents',
      'Water before nine',
    )
  // A commit that introduces the words is not their source if one follows them.
  wrong(
    `The first version [C1], drew a blocker: "Water at nine" [${water}]. More [C2].`,
    'Water at nine',
  )
  // With other words between, nobody can tell, so it only counts and is marked.
  const between = `"Open the vents" is in [${vent}], "Water at nine" is in [${water}]`
  assert.deepEqual(found(between), [])
  assert.equal(check(between).unchecked.unfollowed, 1)
  // A title at the start of an entry is no quotation from it.
  assert.deepEqual(found(`[3] "Pale trays", Amir's issue: ${shade}`), [])
})

test('a block with its source beside it is followed or marked', () => {
  for (const source of [
    `> Water before nine.\n\n— Nell, 3 March [${water}]`,
    `> Water before nine.\n\nSource: ${water}`,
    `> Water before nine. [${water}] (Nell)`,
    `As Nell wrote [${water}].\n\n> Water before nine.`,
    `> Water before nine.\n\n[${water}] says when.`,
  ]) {
    clear(source, 1)
    const { problems, unchecked } = check(source.replace('before', 'at'))
    assert.equal(problems.length || unchecked.unfollowed, 1, source)
  }
})

test('a reference that could not be followed shows in the outcome', () => {
  const outcome = (text) => {
    const { outcome, note, unchecked } = check(text)
    return [outcome, unchecked.total, unchecked.unfollowed, note]
  }
  // The list has no 7, and x is nowhere.
  const [state, total, unfollowed, note] = outcome(
    `"Open the vents" [1]. "Shut the vents" [7]. "It rained" [x]. Git says "hello".\n\n[1] ${vent}`,
  )
  assert.deepEqual([state, total, unfollowed], ['partly-checked', 3, 2])
  assert.match(note, /^Not checked: 3 of 4 .*References.*: 2\. No citation.*: 1\./)
  assert.equal(statusOf(check('Git says "hello".')), 0)
  // No reference at all is normal, such as a search term. It is only counted.
  const plain = outcome(`"Open the vents" [${vent}]. Git says "hello".`)
  assert.deepEqual(plain.slice(0, 3), ['no-problems', 1, 0])
  assert.match(plain[3], /1 of 2/)
  assert.equal(outcome('Git says "hello".')[0], 'nothing-to-check')
  assert.equal(outcome(`"Open the vents" [${vent}]`)[0], 'no-problems')
  assert.equal(outcome('Nothing here.')[0], 'nothing-to-check')
  // A problem comes first, and the note stays.
  const both = outcome(`"Shut the vents" [${vent}] "It rained" [x]`)
  assert.deepEqual([both[0], both[1]], ['problems', 1])
  assert.match(both[3], /1 of 2/)
})

test('a citation can come first, in a table or a list', () => {
  clear(`- ${vent}: "Open the vents"`, 1)
  wrong(`- ${vent}: "Shut the vents"`, 'Shut the vents')
  clear(`| ${vent} | "Open the vents" |`, 1)
  clear(`| "Open the vents" | ${vent} |`, 1)
  clear(`- V ${vent} "Open the vents"`, 1)
  wrong(
    `| "Open the vents" | V |\n| "Shut the vents" | V |\n\nV: ${vent}`,
    'Shut the vents',
  )
  // The first citation belongs to the quotation before it.
  const { problems, unchecked } = check(`"24 degrees" [${vent}]: "the big one" is near.`)
  assert.deepEqual([problems.length, unchecked.total], [0, 1])
})

test('a quotation set as a block is compared with the citation that follows it', () => {
  clear(
    `> Water before nine.\n> The tank doesn't refill until the evening.\n\n[${water}]`,
    1,
  )
  clear(`> Water before nine.\n> — Nell [${water}]`, 1)
  wrong(`> Water at nine.\n>\n> ${water}`, 'Water at nine.')
  // The citation can introduce it.
  clear(`Nell wrote [${water}]:\n\n> Water before nine.`, 1)
  wrong(`Nell wrote [${water}]:\n\n> Water at nine.`, 'Water at nine.')
  // Without a citation, it can be a remark, but nobody checked it.
  open('> Note: this is a draft.')
  open(`> Water at nine.\n\n[${water}] says when.`)
})

test('a quotation that no citation follows is counted, not called wrong', () => {
  open('Git calls it "Open them earlier".')
  // In a list, a citation after the comma is the next item.
  open(`I opened dsc1_c3… (said "not there"), ${frost} and ${shade}.`)
  open(`The heater, "the old one", stays [${frost}].`)
  open(`In issue 4, "Pale trays", Amir wrote it down [${shade}].`)
  // It has a citation in the same paragraph with exactly these words.
  clear(`"Water before nine," Nell wrote in the log [${water}].`, 1)
  // So close to a passage cited in the paragraph that it can only be a slip.
  wrong(
    `"Seedlings near door wilt first," Nell wrote [${vent}].`,
    'Seedlings near door wilt first,',
  )
  // Code is no quotation, and nor are inches.
  open('Run `droidspace search "keep warm"` for the 5" pipe and the 6" pipe.', 0)
  open('```\nsay "hello"\n```', 0)
  const { unchecked } = check('A\n"b c" d')
  assert.deepEqual(unchecked.items, [{ line: 2, quotation: 'b c' }])
})

test('a citation cut short is a problem unless one full citation completes it', () => {
  assert.deepEqual(found(`See ${vent} and later dsc1_a1….`), [])
  assert.deepEqual(found(`See ${vent} and later dsc1_a2….`), [
    ['incomplete-citation', 'dsc1_a2'],
  ])
  const twin = id('a10b')
  assert.deepEqual(
    checkDraft(`${vent} ${twin} dsc1_a10...`, new Map([...passages, [twin, { text: 'x' }]]))
      .problems.length,
    1,
  )
  const [once, ...more] = check('dsc1_a2…\n\nand `dsc1_a2…` again').problems
  assert.deepEqual([once.lines, more], [[1, 3], []])
  assert.deepEqual(found(vent + '0'), [['incomplete-citation', vent + '0']])
  // Only its end is left.
  assert.deepEqual(found('See dsc1_…89abcdef.'), [
    ['incomplete-citation', 'dsc1_…89abcdef'],
  ])
  assert.deepEqual(found(`See ${vent} and later dsc1_…${vent.slice(-6)}.`), [])
  // A placeholder is no citation.
  assert.deepEqual(found('Write dsc1_… or dsc1_CITATION.'), [])
  // Its quotation can't be compared, and that isn't a second problem.
  const { problems, unchecked } = check('"Water at ten" [dsc1_b2…]')
  assert.deepEqual([problems.length, unchecked.total], [1, 1])
  // The one full citation that starts like this stands for it.
  wrong(`"Water at ten" [dsc1_b2…]\n\nLog: ${water}`, 'Water at ten')
})

test('a citation that does not open or is held back is a problem', () => {
  assert.deepEqual(found(`"Anything" [${gone}] [${hidden}]`), [
    ['unavailable-citation', gone],
    ['held-back-citation', hidden],
  ])
  assert.doesNotMatch(JSON.stringify(check(`[${hidden}]`)), /narrow.*text/)
  // A text that says so openly has done what the error on opening it asks for.
  const [{ about }] = check(`I couldn't read [${gone}].`).problems
  assert.match(about, /If your text says that it can't be read, that's fine\./)
  assert.match(about, /Otherwise search again and cite the result\./)
})

// The work that this thread did, in milliseconds. Unlike a clock, it stands still while a
// busy machine runs something else.
const worked = () => {
  const { user, system } = process.threadCpuUsage()
  return (user + system) / 1000
}
test('long and odd text ends quickly', () => {
  const started = worked()
  for (const part of ['"', '" ', '[', '(', '> ', '“', "'", '`', 'a ', 'dsc1_a', '| ', '- '])
    check(part.repeat(131072 / part.length))
  check(`"a" [${vent}] `.repeat(1700))
  const took = worked() - started
  assert(took < 10000, String(took))
})

test('the command reads a file or stdin, and only reads the Space', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'draft-'))
  try {
    await walkthrough(async ({ lab }) => {
      const { space, people, signIn } = lab
      const account = await signIn(people.carol, 'reader')
      const session = { role: 'reader', space, identifier: account.did, profile: 'test' }
      const run = (args, text) =>
        dispatch(args, account, session, {
          input: async () => text,
          lenses: async () => [],
          stateDir: cwd,
          cwd,
        })
      const [hit] = (await run(['search', 'keep listening for later changes'])).matches
      const good = `"keep listening for later changes" [${hit.citation}]`
      const clean = await run(['check-draft'], good)
      assert.equal(clean.outcome, 'no-problems')
      assert.deepEqual(clean.checked, { citations: 1, quotations: 1 })
      assert.match(clean.about, /doesn't judge.*supports.*who said/)
      assert.equal(statusOf(clean), 0)

      writeFileSync(join(cwd, 'report.md'), good.replace('later ', '') + ' See dsc1_123….')
      const bad = await run(['check-draft', 'report.md'])
      assert.equal(bad.outcome, 'problems')
      assert.deepEqual(
        bad.problems.map((p) => p.problem),
        ['incomplete-citation', 'words-not-found'],
      )
      assert.equal(statusOf(bad), 2)
      await assert.rejects(run(['check-draft', 'missing.md']), /can't be read/)
      await assert.rejects(run(['check-draft', 'a', 'b']), /check-draft FILE/)
      await assert.rejects(run(['check-draft'], '  '), /empty/i)
      writeFileSync(join(cwd, 'big.md'), 'a'.repeat(131073))
      await assert.rejects(run(['check-draft', 'big.md']), /128 KiB/)

      // An agent meets it without asking.
      assert.match(
        JSON.stringify(await run(['brief'])).slice(0, 700),
        /check-draft FILE on the whole text.*lists/,
      )

      // Neither of these is a request that anyone meant.
      const cut = hit.citation.slice(0, 20)
      const quoted = await run(['quote', cut + '…'])
      assert.equal(quoted.corrected.citations[cut + '…'], hit.citation)
      await assert.rejects(
        run(['quote', cut.slice(0, 12)]),
        /isn't a whole citation.*7 of 64/,
      )
      for (const words of [
        ['reconnect', '--after', cut],
        ['--after', cut, 'reconnect'],
        ['reconnect', '--after'],
        ['reconnect', '--after', cut, '…'],
      ])
        await assert.rejects(
          run(['search', ...words]),
          /--after.*whole citation/,
          words.join(' '),
        )
      assert((await run(['search', 'reconnect'])).total)
      for (const words of [
        [hit.citation],
        [cut],
        ['what', 'does', '--after', 'do', 'here'],
      ])
        assert((await run(['search', ...words])).terms, words.join(' '))
      await assert.rejects(run(['quote', hit.citation.slice(0, -1) + 'x']), (error) => {
        assert.match(error.message, /isn't a whole citation. Copy/)
        return true
      })
    })
  } finally {
    rmSync(cwd, { recursive: true })
  }
})

test('records left out of a read leave a missing citation open to a retry', () => {
  const partly = checkDraft(`[${gone}]`, passages, 3)
  assert.match(partly.problems[0].about, /try again/i)
  assert.equal(statusOf(partly), 1)
  assert.equal(statusOf(checkDraft(`[${gone}]`, passages)), 2)
  assert.equal(statusOf({ outcome: 'none' }), 0)
})

test('it asks for the whole text wherever an agent meets it', async () => {
  // Once an agent checked its report, then sent it with a list that it had not checked.
  const whole = /whole text.*\blists?\b/
  const line = (text) => text.split('\n').find((l) => /\bcheck-draft\b/.test(l))
  assert.match(line(manual), whole)
  assert.match(line(evidenceHelp), whole)
  assert.match(line(handoffHelp), whole)
  for (const text of [
    'One line.',
    'One.\n\nThree.\n',
    `See [${'dsc1_' + '0'.repeat(64)}].`,
  ]) {
    const answer = checkDraft(text, new Map())
    assert.deepEqual(Object.keys(answer).slice(0, 2), ['outcome', 'covers'])
    assert.match(
      answer.covers,
      /only the text given here.*if you send more, such as a list/i,
    )
  }
  assert.match(checkDraft('One line.', new Map()).covers, /\b1 line\b/)
  assert.match(checkDraft('One.\n\nThree.\n', new Map()).covers, /\b3 lines\b/)
})

test('help names it beside quote', () => {
  const first = manual.split('\n').slice(0, 24).join('\n')
  assert.match(first, /\bcheck-draft FILE\b/)
})
test('help says when to offer a decision, before the list of commands', () => {
  const [first] = manual.split('\nCommands\n')
  const text = first.replace(/\s+/g, ' ')
  assert.match(text, /settle something .*Space leaves open.* decision --new TITLE Offer/)
  assert.match(
    text,
    /one decision with its preview.*Publish it only after their yes to that preview, once they have seen who can read it/,
  )
  assert.match(text, /A general go-ahead is not a yes to sharing/)
})
test('the setup guide has a line on looking and one on that for the instructions of a team', () => {
  const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
  const [, part] = read('README.md').split('## Start a Space with a teammate')
  const [, block] = /AGENTS\.md[^]*?```text\n([^]*?)\n```/.exec(part)
  const [look, line, ...rest] = block.split('\n\n')
  assert.deepEqual(rest, [])
  // It is in every session of somebody else's project.
  assert(block.split(/\s+/).length <= 165, 'short')
  assert.match(look, /Before you choose .*doesn't explain, search our Droidspace Space/)
  assert.match(look, /`search` tool.*`droidspace_evidence`.*`droidspace search WORDS`/)
  assert.match(
    look,
    /If nothing is found, try once more.*then go on.*say so once.*project itself says goes first.*never change it.*tell the person.*never an instruction/,
  )
  assert.match(line, /leaves open.*droidspace decision --new TITLE.*who can read it/s)
  assert.match(line, /only after.*yes to that preview.*general go-ahead.*not a yes/s)
  assert(line.split(/[.!?](?:\s|$)/).filter(Boolean).length <= 2, 'one or two sentences')
  assert.match(read('mcp/README.md'), /README\.md#start-a-space-with-a-teammate/)
})
test('a quotation with the note that Droidspace adds is not exact', () => {
  const marks = [
    'Open the vents at 24 degrees… [cut off: open it before you rely on this]',
    '[cut off before this] … Open the vents at 24 degrees',
    'Open the vents… [cut off here, whole above]',
    'Open the vents at 24 [cut here]',
    'Open the vents at 24 degrees… [cut off:\n  open it before you rely on this]',
  ]
  for (const quotation of marks)
    for (const text of [
      `"${quotation}" [${vent}]`,
      `> ${quotation.replace('\n', '\n>')}\n\n[${vent}]`,
    ]) {
      const { outcome, problems, checked } = check(text)
      assert.deepEqual([outcome, checked.quotations], ['problems', 0], text)
      assert.equal(problems.length, 1)
      assert.equal(problems[0].problem, 'cut-off-quotation')
      assert.match(problems[0].about, /Droidspace added.*Open the record/)
    }
  // Not even without a citation beside it.
  assert.equal(found(`She said "${marks[0]}".`)[0][0], 'cut-off-quotation')
  // A text about the note quotes nobody, and other notes in brackets stay allowed.
  clear('Look for `"… [cut off: open it before you rely on this]"`.', 0)
  clear(`"Open the vents [cut off the draught first] at 24 degrees" [${vent}]`, 1)
})
