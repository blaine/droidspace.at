const palettes = [
  [
    '#191344',
    '#5642a0',
    '#b784d4',
    '#ffaa86',
    '#ffdeb0',
    '#ffdfaf',
    '#ff977a',
    '#d0649c',
    '#8a58ad',
    '#634194',
    '#342467',
    '#211943',
    '#110e2c',
  ],
  [
    '#151337',
    '#302d7d',
    '#836cd2',
    '#e09cc5',
    '#ffd49e',
    '#fff49f',
    '#fcbb63',
    '#eb7c8a',
    '#7767ad',
    '#524489',
    '#30255f',
    '#201643',
    '#100e29',
  ],
  [
    '#0b163c',
    '#254889',
    '#599bc2',
    '#f0a0b5',
    '#ffc985',
    '#fff2b2',
    '#ffa56b',
    '#ed6775',
    '#6876b3',
    '#435386',
    '#263364',
    '#161d45',
    '#0b112a',
  ],
  [
    '#17143e',
    '#55358d',
    '#cf66a0',
    '#ff976d',
    '#ffe09b',
    '#fff2ad',
    '#ffb44f',
    '#f17b54',
    '#af638b',
    '#7c467e',
    '#44255e',
    '#241941',
    '#120e2b',
  ],
  [
    '#101435',
    '#223c76',
    '#467f99',
    '#91cfc0',
    '#fbe99d',
    '#fff7ce',
    '#f9c06d',
    '#ee8766',
    '#53869e',
    '#39617d',
    '#203960',
    '#172544',
    '#0a132c',
  ],
  [
    '#120e37',
    '#2b226c',
    '#5041a3',
    '#9969d5',
    '#ffac92',
    '#ffdfb5',
    '#ff9890',
    '#cf61a6',
    '#765ba8',
    '#4c3a8f',
    '#32256b',
    '#20184c',
    '#0b0b29',
  ],
]
function robot(color, hi, tag) {
  return `<g stroke="#14122b" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.9">
  <path d="M-20-21l-6 12 10 4M15-20l8 11-7 7" fill="none" stroke-width="11"/>
  <path d="M-20-21l-6 12 10 4M15-20l8 11-7 7" fill="none" stroke="${color}" stroke-width="5"/>
  <path d="M-13-8l-1 8m24-8v8" stroke-width="10"/>
  <path d="M-22 0q0-7 8-7t9 7zm25 0q0-7 7-7t12 7Z" fill="${hi}"/>
  <rect x="-19" y="-38" width="39" height="31" rx="10" fill="${color}"/>
  <rect x="-11" y="-29" width="21" height="15" rx="4" fill="#362e55"/>
  <path d="M-5-23h4m4 0h1" stroke="${tag}" stroke-width="3"/>
  <path d="M-21-39l-5 7q17 5 32-2l-1-7" fill="${tag}"/>
  <g class="bip">
    <path d="M0-61l-4-22" stroke-width="3.8"/>
    <circle cx="-4" cy="-82" r="4.5" fill="${tag}"/>
    <rect x="-34" y="-54" width="68" height="16" rx="6" fill="${tag}"/>
    <rect x="-29" y="-70" width="58" height="38" rx="15" fill="${color}"/>
    <path d="M-26-48v-8q1-12 13-12h29q10 1 10 11l-1 5" fill="${hi}" stroke="none"/>
    <rect x="-19" y="-61" width="43" height="23" rx="10" fill="#181632" stroke-width="1.5"/>
    <path d="M-10-58H9" stroke="#49456c" stroke-width="2"/>
    <path d="M-5-52v6m16-6v6" stroke="#fff8d1" stroke-width="4.2"/>
    <path d="M-24-47v4" stroke="${tag}" stroke-width="3"/>
  </g></g>`
}
// Local illustration only. The key selects the sky and star field but is
// never embedded in the SVG or sent to a remote image service.
export function landscape(key, pair = false, guest = false, env = false, wide = false) {
  let seed = 237
  for (const c of key) seed = (seed * 31 + c.charCodeAt(0)) % 2147483647
  const scene = seed % palettes.length
  const small = wide
  const id = 'ff',
    p = palettes[scene],
    ref = (k) => `url(#${id}${k})`
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const pick = (a, b) => +(a + rnd() * (b - a)).toFixed(1)
  const times = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join('')
  const grad = (k, a, deg = false) =>
    `<linearGradient id="${id}${k}" x1="0" x2="${deg ? '.35' : '0'}" y1="0" y2="1">${a.map(([x, c]) => `<stop offset="${x}" stop-color="${c}"/>`).join('')}</linearGradient>`
  const trees = (count, from, to, y1, y2, height, c) => {
    let pts = ''
    for (let i = 0; i < count; i++) {
      const a = i / count,
        x = from + (to - from) * a,
        y = y1 + (y2 - y1) * a + pick(-2, 3),
        h = pick(height * 0.23, height) * (1 - a * 0.65)
      const shape = [
        [-0.15, 0],
        [-0.1, 0.2],
        [-0.145, 0.2],
        [-0.07, 0.47],
        [-0.1, 0.47],
        [0, 1],
        [0.09, 0.5],
        [0.056, 0.5],
        [0.13, 0.24],
        [0.085, 0.27],
        [0.17, 0],
      ]
      pts +=
        'M' +
        shape
          .map(([dx, dy]) => (x + dx * h).toFixed(1) + ',' + (y - dy * h).toFixed(1))
          .join(' ') +
        'Z'
    }
    return `<path d="${pts}" fill="${c}"/>`
  }
  const fir = (x, y, h, c) => {
    let d = 'M-1 0L0-100L1 0Z'
    for (let i = 0; i < 15; i++) {
      const w = 2 + i * 0.97,
        yt = -100 + i * 5.7
      for (let s of [1, -1]) {
        const b = (w * pick(0.62, 1.17) * s).toFixed(1)
        d += `M0 ${yt}Q${s * 1.5} ${yt + 6} ${b} ${yt + 13}l${-s * 3}-1 2 3-4-1 1 2L0 ${yt + 12}Z`
      }
    }
    return `<path d="${d}" transform="translate(${x} ${y}) scale(${h / 100})" fill="${c}"/>`
  }
  const sparks = times(
    small ? 22 : 104,
    () =>
      `<circle cx="${pick(0, 400)}" cy="${pick(0, 320)}" r="${pick(0.35, 1.45)}" opacity="${pick(0.3, 0.91)}"/>`,
  )
  const stars = [
    [53, 104, 6],
    [260, 67, 5],
    [120, 264, 6],
    [69, 235, 4],
    [298, 268, 4],
    [365, 139, 8],
    [154, 76, 3],
    [323, 218, 4],
    [36, 163, 3],
  ]
  const water = times(
    small ? 20 : 104,
    () =>
      `<path stroke="${rnd() < 0.6 ? p[4] : p[8]}" stroke-width="${pick(0.45, 2.5)}" opacity="${pick(0.23, 0.72)}" d="M${pick(-40, 386)} ${pick(363, 505)}h${pick(4, 80)}"/>`,
  )
  const light = times(
    small ? 10 : 56,
    (i) =>
      `<path opacity="${pick(0.35, 0.97)}" d="M${pick(99, 149)} ${364 + i * 2.15}h${pick(4, 39)}"/>`,
  )
  const flies = times(small ? 5 : 21, (i) => {
    const x = pick(3, 396),
      y = pick(349, 555),
      r = pick(0.8, 2.35)
    return `<g transform="translate(${x} ${y})"><g class="fly" style="animation-delay:-${i * 0.51}s"><circle r="${r * 6}" fill="${ref('glow')}"/><circle r="${r}" fill="#fff9a2"/></g></g>`
  })
  const bot =
    guest && !pair
      ? robot('#e88059', '#ffbe7d', '#bd9dff')
      : robot('#b3abcd', '#fff7dc', '#ff995e')
  const sky = `<svg class="world" viewBox="${wide ? '0 196 400 210' : '0 0 400 600'}" preserveAspectRatio="xMidYMid slice" width="400" height="${wide ? 210 : 600}" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
 <style>
 @media(prefers-reduced-motion:no-preference) {
 .fly {animation:float 3s ease-in-out infinite alternate}
 .bip {animation:bob 4s ease-in-out infinite}
 }
 @keyframes float{to{opacity:.5;transform:translate(2px,-9px)}}
 @keyframes bob{0%,72%,100%{transform:translateY(0)}82%{transform:translateY(-3px)}}
 </style>
 <defs>
 ${grad('sky', [
   [0, p[0]],
   [0.25, p[1]],
   [0.42, p[2]],
   [0.54, p[3]],
   [0.6, p[4]],
   [1, p[4]],
 ])}
 ${grad(
   'globe',
   [
     [0, p[5]],
     [0.32, p[6]],
     [0.71, p[7]],
     [1, p[1]],
   ],
   true,
 )}
 ${grad('lake', [
   [0, p[3]],
   [0.22, p[2]],
   [0.62, p[1]],
   [1, p[0]],
 ])}
 <radialGradient id="${id}glow"><stop stop-color="#fff865" stop-opacity=".75"/><stop offset="1" stop-color="#faff72" stop-opacity="0"/></radialGradient>
 <clipPath id="${id}disc"><circle r="83"/></clipPath>
 </defs>
 <rect width="400" height="600" fill="${ref('sky')}"/>
 <g fill="#fffbe2">${sparks}${stars.map(([x, y, r]) => `<path d="M0 -10Q1-1 9 0 1 1 0 10-1 1-9 0-1-1 0-10" transform="translate(${x} ${y}) scale(${r * 0.12})"/>`).join('')}</g>
 <path d="M44 202L131 119L48 203Z" fill="#fffce5" opacity=".7"/><circle cx="46" cy="201" r="1.7" fill="#fff"/>
 <g class="planet" transform="${wide ? 'translate(185 279) scale(.76)' : 'translate(210 180)'}"><g transform="rotate(-23)">
 <ellipse rx="181" ry="32" fill="none" stroke="#fff8d3" stroke-width="1" stroke-opacity=".74" stroke-dasharray="1 5"/>
 <ellipse rx="158" ry="24" fill="none" stroke="${p[5]}" stroke-width="7"/>
 <circle r="83" fill="${ref('globe')}"/>
 <g clip-path="url(#${id}disc)">
 <path d="M-100-62Q-16-36 91-77M-103-52Q-10-12 94-51M-82-19Q0 4 96-19M-95 24Q4 61 100 15M-82 49Q-4 76 98 37" fill="none" stroke="${p[5]}" stroke-width="6" opacity=".19"/>
 <path d="M-82-45Q7-13 92-57M-98-17Q-23 20 97-15M-85 34Q-24 69 94 32" stroke="#ffefc3" stroke-width="1.7" opacity=".46" fill="none"/>
 <path d="M24-90C91 8-8 68-94 38L24 108 133 29 76-87Z" fill="${p[1]}" opacity=".19"/></g>
 <path d="M-158 0A158 24 0 0 0 158 0" fill="none" stroke="${p[5]}" stroke-width="7"/>
 <path d="M-167 0A167 30 0 0 0 167 0" fill="none" stroke="${p[5]}" stroke-width="1.3"/>
 <circle cx="115" cy="-24" r="10" fill="#fff5ba"/><circle cx="-121" cy="24" r="5.5" fill="#fad995"/>
 </g></g>`
  return (
    'data:image/svg+xml;charset=utf-8,' +
    encodeURIComponent(
      sky +
        `
 <g opacity=".72" fill="#fff6d4">
 <path d="M0 279l86 2 30 3-116-1zM225 295l95-2 18 3zm73-28 102-12v7zM66 307h82l21 3H93Z"/></g>
 <circle cx="132" cy="346" r="32" fill="#fff7c9"/>
 <path d="M0 282L42 301 60 296 73 316 92 314 148 343 161 333 173 337 215 300 235 311 257 290 270 300 300 281 335 305 400 254V370H0Z" fill="${p[8]}"/>
 <path d="M152 342l63-42-20 33 5-15zm81-29 24-23-10 19-25 12zm39-11 28-21-14 23-9-1-20 19zm78-6 50-42-28 38z" fill="${p[4]}" opacity=".62"/>
 <path d="M0 288l65 36 21 1 41 20 54 9 57-28 14 2 21-13 17 3 66-25 44-8v83H0Z" fill="${p[9]}"/>
 <path d="M0 347l55-6 84 14 46 4 82-10 23-10 110-12v38H0Z" fill="${p[10]}"/>
 <path fill="${ref('lake')}" d="M0 363H400V600H0Z"/>
 ${water}<g fill="none" stroke="#ffedac" stroke-width="1.6">${light}</g>
 <path d="M400 291Q362 323 295 351L210 374 400 381Z" fill="${p[10]}"/>
 ${trees(small ? 28 : 74, 400, 220, 303, 376, 48, p[10])}
 <path d="M400 375l-178-1 97 8 81 17Z" fill="${p[10]}" opacity=".58"/>
 <path d="M0 328l99 42 66 19L0 396Z" fill="${p[11]}"/>
 ${trees(small ? 32 : 86, 0, 158, 328, 390, 45, p[11])}
 <path d="M0 394l134-4-20 8L0 423Z" fill="${p[10]}" opacity=".51"/>
 <path d="M400 370l-59 21-69 10 128 9Z" fill="${p[11]}"/>
 ${trees(36, 400, 296, 366, 403, 64, p[11])}
 ${fir(363, 443, 129, p[11])}${fir(389, 448, 173, p[11])}${fir(341, 439, 76, p[11])}
 <path d="M0 413l57 16 24 24 61 23-27 6-115 5z" fill="${p[11]}"/>
 ${fir(37, 453, 182, p[11])}${fir(62, 454, 104, p[11])}${fir(78, 461, 83, p[11])}
 ${fir(398, 498, 210, p[12])}${fir(375, 492, 126, p[12])}
 <path d="M400 426L338 461 324 477 295 481 258 475 214 485 173 507 151 522 79 545 0 497V600H400Z" fill="${p[11]}"/>
 <path d="M400 449l-62 25-55 11-58-3-49 15-23 9 74 5 37 8 85-13Z" fill="${p[9]}"/>
 <path d="M400 464l-62 13-59 17-70 2-56 10 32 8-27 13 86-14-110 34-45 19 198-9 113 9Z" fill="${p[10]}"/>
 <path d="M400 466l-60 22-43 2-32 22-46 16-32-2-73 26L0 470V600H400Z" fill="${p[12]}"/>
 ${fir(8, 504, 238, p[12])}${fir(54, 522, 125, p[12])}${fir(87, 573, 104, p[12])}
 <g class="camp" transform="${wide ? 'translate(104 59) scale(.67)' : 'translate(0 0)'}">
 <ellipse cx="255" cy="487" rx="48" ry="5" fill="${p[11]}"/>
 <g transform="translate(${pair ? 224 : 261} 484) scale(${pair ? 0.97 : -1.05} 1.05)">${bot}</g>
 ${pair ? `<g transform="translate(293 483) scale(-.88 .88)">${robot('#e88059', '#ffbe7d', '#bd9dff')}</g>` : ''}
 ${env ? `<g transform="translate(176 408) rotate(-17)"><g class="letter"><path d="M-23-16H23V16H-23Z" fill="#fff6dc" stroke="#281c49" stroke-width="2.5"/><path d="M-23-16L0 2 23-16" fill="#ffbc82" stroke="#281c49" stroke-width="2.5"/><circle r="5" fill="#ed695c"/></g></g>` : ''}
 </g>
 ${flies}</svg>`,
    )
  )
}
