// Draws every profile card twice (light and dark) into profile/cards/, then writes README.md.
// Cards are loaded by GitHub as images: no JavaScript, no hover, no external references.
// Everything animates with CSS keyframes inside each SVG, and every card loops.
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import subsetFont from 'subset-font'
import * as simpleIcons from 'simple-icons'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const CARDS = join(HERE, 'cards')

const config = JSON.parse(await readFile(join(HERE, 'config.json'), 'utf8'))

/* ── Data ─────────────────────────────────────────────────────────────────
   Real numbers when fetch.mjs has run, otherwise sample data clearly labelled. */

const SAMPLE = {
  sample: true,
  stats: { commits: 420, pullRequests: 64, issues: 31, stars: 12, repos: 7, followers: 9 },
  languages: [
    { name: 'TypeScript', percent: 54 },
    { name: 'Python', percent: 21 },
    { name: 'JavaScript', percent: 13 },
    { name: 'CSS', percent: 7 },
    { name: 'HTML', percent: 5 },
  ],
  profiles: [
    { id: 'personal', label: 'Personal', username: 'you', calendar: sampleCalendar(0.72), streaks: { longest: { length: 23, start: '2026-04-02', end: '2026-04-24' }, current: { length: 6, start: '2026-12-16', end: '2026-12-21' } } },
    { id: 'company', label: 'Company', username: 'you-at-work', calendar: sampleCalendar(0.34), streaks: { longest: { length: 48, start: '2026-02-03', end: '2026-03-22' }, current: { length: 11, start: '2026-12-11', end: '2026-12-21' } } },
  ],
}

function sampleCalendar(quiet = 0.72) {
  // Deterministic, so a sample render does not churn the repo on every run.
  let seed = 20261221
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
  const days = []
  const end = new Date('2026-12-21T00:00:00Z')
  for (let i = 364; i >= 0; i--) {
    const d = new Date(end.getTime() - i * 86400000)
    const r = rand()
    days.push({ date: d.toISOString().slice(0, 10), count: r > quiet ? Math.floor(rand() * 11) : r > quiet * 0.7 ? Math.floor(rand() * 4) : 0 })
  }
  return { total: days.reduce((a, b) => a + b.count, 0), private: 0, from: days[0].date, to: days.at(-1).date, days }
}

let data
try {
  data = JSON.parse(await readFile(join(HERE, 'data', 'github.json'), 'utf8'))
  // A file written by an older fetch.mjs is not worth half-rendering.
  if (!Array.isArray(data.profiles) || !data.stats) throw new Error('stale shape')
} catch {
  data = SAMPLE
}
const IS_SAMPLE = data.sample !== false

/* ── Palette ──────────────────────────────────────────────────────────────
   The documented red scheme, plus a hue rotation for any other named accent. */

// The portfolio's own tokens, from hasnat-hassan.me: a monochrome scheme with
// no accent hue. card/border/text/dim are --color-card/-hairline/-fg/-dim.
const BASE = {
  light: { card: '#FBFBFA', border: '#DCDCDA', text: '#111111', mid: '#4F4F4F', dim: '#8D8D8A', ramp: ['#E7E7E4', '#C6C6C2', '#949491', '#55554F', '#111111'] },
  dark: { card: '#0D0D0D', border: '#1F1F1F', text: '#F0F0F0', mid: '#AAAAAA', dim: '#666666', ramp: ['#1A1A1A', '#333333', '#5C5C5C', '#9C9C9C', '#F0F0F0'] },
}
// The language grid, strongest first, so five languages stay distinguishable
// without colour.
const LANG_SCALE = {
  light: ['#111111', '#3F3F3F', '#6E6E6E', '#9C9C9C', '#C8C8C5'],
  dark: ['#F0F0F0', '#B8B8B8', '#858585', '#5A5A5A', '#363636'],
}
const HUES = { red: 0, orange: 24, amber: 42, green: 140, teal: 168, cyan: 188, blue: 214, indigo: 238, violet: 266, pink: 330 }

function hexToRgb(h) {
  const n = parseInt(h.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
const toHex = (rgb) => '#' + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')

function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, s, l]
}
function hslToRgb([h, s, l]) {
  h = ((h % 360) + 360) % 360 / 360
  if (s === 0) return [l * 255, l * 255, l * 255]
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const f = (t) => {
    t = t < 0 ? t + 1 : t > 1 ? t - 1 : t
    if (t < 1 / 6) return p + (q - p) * 6 * t
    if (t < 1 / 2) return q
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
    return p
  }
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255]
}
function rotate(hex, deg) {
  if (!deg) return hex
  const [h, s, l] = rgbToHsl(hexToRgb(hex))
  return toHex(hslToRgb([h + deg, s, l]))
}

const SHIFT = HUES[String(config.accent ?? 'red').toLowerCase()] ?? 0
const THEMES = Object.fromEntries(
  Object.entries(BASE).map(([k, t]) => [k, { ...t, card: rotate(t.card, SHIFT), border: rotate(t.border, SHIFT), text: rotate(t.text, SHIFT), mid: rotate(t.mid, SHIFT), dim: rotate(t.dim, SHIFT), ramp: t.ramp.map((c) => rotate(c, SHIFT)) }]),
)
const ACCENT = (theme) => theme.ramp[4]

// Seven shades for the avatar. Index 0 is the card itself (the plain backdrop
// of the photo), 1..6 run dim to bright in dark mode and pale to deep in light,
// so the face reads the same way round in both.
// Index 0 is the card itself. The darkest subject shade sits well clear of the
// card: at #242424 on #0D0D0D the shadowed cheeks dropped out and the face read
// as two pieces with a gap across the middle.
const AVATAR_RAMP = {
  dark: ['#0D0D0D', '#3E3E3E', '#555555', '#707070', '#949494', '#C4C4C4', '#F0F0F0'],
  light: ['#FBFBFA', '#D2D2CF', '#B0B0AD', '#8A8A87', '#5E5E5C', '#343432', '#111111'],
}
const avatarRamp = (theme) => AVATAR_RAMP[theme].map((c) => rotate(c, SHIFT))

/* ── Font ─────────────────────────────────────────────────────────────────
   JetBrains Mono, subset to the glyphs a card actually uses, base64 inside it. */

const FONTS = {
  regular: await readFile(join(HERE, 'fonts', 'JetBrainsMono-Regular.ttf')),
  bold: await readFile(join(HERE, 'fonts', 'JetBrainsMono-Bold.ttf')),
}
const subsetCache = new Map()
async function fontFace(weight, chars) {
  const text = [...new Set([...chars])].sort().join('')
  const key = weight + '|' + text
  if (!subsetCache.has(key)) {
    const buf = await subsetFont(FONTS[weight], text, { targetFormat: 'woff2' })
    subsetCache.set(key, buf.toString('base64'))
  }
  return `@font-face{font-family:'JBM';font-style:normal;font-weight:${weight === 'bold' ? 700 : 400};src:url(data:font/woff2;base64,${subsetCache.get(key)}) format('woff2')}`
}

/* ── SVG plumbing ─────────────────────────────────────────────────────────
   Every card loops: build, hold, clear, build again. The resting state is the
   finished card, and prefers-reduced-motion stops all movement. */

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const r2 = (n) => Math.round(n * 100) / 100

function keyframes(period) {
  // Hold for as much of the cycle as possible: the finished card is the point,
  // the rebuild is the flourish.
  const build = 0.9 / period * 100, settle = 1.6 / period * 100, clear = (period - 1.2) / period * 100, gone = (period - 0.3) / period * 100
  return `
@keyframes pop{0%{opacity:0;transform:scale(.25)}${r2(build)}%{opacity:1;transform:scale(1.18)}${r2(settle)}%{opacity:1;transform:scale(1)}${r2(clear)}%{opacity:1;transform:scale(1)}${r2(gone)}%{opacity:0;transform:scale(.25)}100%{opacity:0;transform:scale(.25)}}
@keyframes fade{0%{opacity:0}${r2(settle)}%{opacity:1}${r2(clear)}%{opacity:1}${r2(gone)}%{opacity:0}100%{opacity:0}}
@keyframes flip{0%{opacity:0;transform:scaleX(0)}${r2(build)}%{opacity:1;transform:scaleX(1.1)}${r2(settle)}%{opacity:1;transform:scaleX(1)}${r2(clear)}%{opacity:1;transform:scaleX(1)}${r2(gone)}%{opacity:0;transform:scaleX(0)}100%{opacity:0;transform:scaleX(0)}}
@keyframes rise{0%{opacity:0;transform:translateY(14px) scaleY(.1)}${r2(build)}%{opacity:1;transform:translateY(0) scaleY(1.06)}${r2(settle)}%{opacity:1;transform:translateY(0) scaleY(1)}${r2(clear)}%{opacity:1;transform:translateY(0) scaleY(1)}${r2(gone)}%{opacity:0;transform:translateY(14px) scaleY(.1)}100%{opacity:0;transform:translateY(14px) scaleY(.1)}}
@keyframes draw{0%{stroke-dashoffset:var(--len)}${r2(settle)}%{stroke-dashoffset:0}${r2(clear)}%{stroke-dashoffset:0}${r2(gone)}%{stroke-dashoffset:var(--len)}100%{stroke-dashoffset:var(--len)}}
@keyframes sweep{0%{opacity:0;transform:translateX(-120%)}${r2(build)}%{opacity:.85}${r2(settle * 1.9)}%{opacity:0;transform:translateX(120%)}100%{opacity:0;transform:translateX(120%)}}
@keyframes grow{0%{transform:scaleX(0)}${r2(settle * 2.4)}%{transform:scaleX(1)}${r2(clear)}%{transform:scaleX(1)}${r2(gone)}%{transform:scaleX(0)}100%{transform:scaleX(0)}}`
}

async function card({ name, w, h, theme, period = 12, chars = '', defs = '', body, usesData = false }) {
  const t = THEMES[theme]
  const face = [await fontFace('regular', chars + ' '), await fontFace('bold', chars + ' ')].join('')
  const css = `
${face}
*{font-family:'JBM',ui-monospace,monospace}
.bg{fill:${t.card}}
.bd{fill:none;stroke:${t.border};stroke-width:2}
.t{fill:${t.text}}
.d{fill:${t.dim}}
.m{fill:${t.mid}}
.a{fill:${ACCENT(t)}}
.an{transform-box:fill-box;transform-origin:center;animation-duration:${period}s;animation-timing-function:cubic-bezier(.34,1.3,.5,1);animation-iteration-count:infinite;animation-fill-mode:both}
.pop{animation-name:pop}
.fade{animation-name:fade;animation-timing-function:ease}
.flip{animation-name:flip}
.rise{animation-name:rise;transform-origin:bottom}
.grow{animation-name:grow;transform-origin:left;animation-timing-function:ease-out}
.drw{animation-name:draw;animation-timing-function:ease;stroke-dasharray:var(--len);stroke-dashoffset:var(--len)}
.swp{animation-name:sweep;animation-timing-function:ease-in-out}
${keyframes(period)}
@media (prefers-reduced-motion:reduce){.an{animation:none!important;opacity:1!important;transform:none!important;stroke-dashoffset:0!important}}`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(name)}">
<style>${css}</style>
${defs ? `<defs>${defs}</defs>` : ''}
<rect class="bg" width="${w}" height="${h}" rx="22"/>
<rect class="bd" x="1" y="1" width="${w - 2}" height="${h - 2}" rx="21"/>
${body}
${IS_SAMPLE && usesData ? sampleTag(w, t) : ''}
</svg>`
  await writeFile(join(CARDS, `${name}-${theme}.svg`), svg)
}

const sampleTag = (w, t) =>
  `<g opacity=".9"><rect x="${w - 134}" y="18" width="112" height="26" rx="13" fill="${t.border}"/><text x="${w - 78}" y="36" text-anchor="middle" font-size="13" fill="${t.dim}">Sample data</text></g>`
const SAMPLE_CHARS = 'Sample data'

/* ── 5x7 pixel font, for the name on the header grid ──────────────────── */

const PIX = {
  A: '01110,10001,10001,11111,10001,10001,10001', B: '11110,10001,10001,11110,10001,10001,11110',
  C: '01110,10001,10000,10000,10000,10001,01110', D: '11110,10001,10001,10001,10001,10001,11110',
  E: '11111,10000,10000,11110,10000,10000,11111', F: '11111,10000,10000,11110,10000,10000,10000',
  G: '01110,10001,10000,10111,10001,10001,01111', H: '10001,10001,10001,11111,10001,10001,10001',
  I: '11111,00100,00100,00100,00100,00100,11111', J: '00111,00010,00010,00010,00010,10010,01100',
  K: '10001,10010,10100,11000,10100,10010,10001', L: '10000,10000,10000,10000,10000,10000,11111',
  M: '10001,11011,10101,10101,10001,10001,10001', N: '10001,11001,10101,10011,10001,10001,10001',
  O: '01110,10001,10001,10001,10001,10001,01110', P: '11110,10001,10001,11110,10000,10000,10000',
  Q: '01110,10001,10001,10001,10101,10010,01101', R: '11110,10001,10001,11110,10100,10010,10001',
  S: '01111,10000,10000,01110,00001,00001,11110', T: '11111,00100,00100,00100,00100,00100,00100',
  U: '10001,10001,10001,10001,10001,10001,01110', V: '10001,10001,10001,10001,10001,01010,00100',
  W: '10001,10001,10001,10101,10101,11011,10001', X: '10001,10001,01010,00100,01010,10001,10001',
  Y: '10001,10001,01010,00100,00100,00100,00100', Z: '11111,00001,00010,00100,01000,10000,11111',
  0: '01110,10011,10101,10101,11001,10001,01110', 1: '00100,01100,00100,00100,00100,00100,01110',
  2: '01110,10001,00001,00010,00100,01000,11111', 3: '11111,00010,00100,00010,00001,10001,01110',
  4: '00010,00110,01010,10010,11111,00010,00010', 5: '11111,10000,11110,00001,00001,10001,01110',
  6: '00110,01000,10000,11110,10001,10001,01110', 7: '11111,00001,00010,00100,01000,01000,01000',
  8: '01110,10001,10001,01110,10001,10001,01110', 9: '01110,10001,10001,01111,00001,00010,01100',
  '.': '00000,00000,00000,00000,00000,01100,01100', '-': '00000,00000,00000,11111,00000,00000,00000',
  ' ': '00000,00000,00000,00000,00000,00000,00000',
}
function pixelCells(text) {
  const cells = []
  let col = 0
  for (const ch of text.toUpperCase()) {
    const rows = (PIX[ch] ?? PIX[' ']).split(',')
    rows.forEach((row, y) => [...row].forEach((bit, x) => bit === '1' && cells.push({ x: col + x, y })))
    col += 6
  }
  return { cells, width: Math.max(0, col - 1), height: 7 }
}

/* ── Avatar, redrawn as a 40x40 grid of squares ───────────────────────── */

const GRID = 40
// Returns the subject's normalised brightness per cell, plus a mask of the
// plain backdrop. The theme decides which way round the shades run.
async function avatarCells() {
  const meta = await sharp(join(HERE, 'avatar.jpg')).metadata()
  // Fractions of the source image, plus how far from the backdrop's colour a
  // cell must be to count as subject. Swap the photo, retune these.
  const c = config.avatarCrop ?? { side: 0.63, left: 0.12, top: 0.141 }
  const side = Math.round(Math.min(meta.width, meta.height) * c.side)
  const left = Math.max(0, Math.min(Math.round(meta.width * c.left), meta.width - side))
  const top = Math.max(0, Math.min(Math.round(meta.height * c.top), meta.height - side))
  const { data: px } = await sharp(join(HERE, 'avatar.jpg'))
    .extract({ left, top, width: side, height: side })
    // Crisper edges between skin, hair and collar once the grid is this coarse.
    .sharpen({ sigma: Math.max(1, side / 40), m1: 0, m2: 3 })
    .resize(GRID, GRID, { fit: 'fill', kernel: 'lanczos3' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })

  const lum = []
  for (let i = 0; i < GRID * GRID; i++) {
    lum.push((0.2126 * px[i * 3] + 0.7152 * px[i * 3 + 1] + 0.0722 * px[i * 3 + 2]) / 255)
  }
  const sorted = [...lum].sort((a, b) => a - b)
  const lo = sorted[Math.floor(sorted.length * 0.02)]
  const hi = sorted[Math.floor(sorted.length * 0.98)]
  const norm = lum.map((v) => Math.max(0, Math.min(1, (v - lo) / Math.max(0.001, hi - lo))))

  // The backdrop is whatever is close to the backdrop's own colour and
  // reachable from the border. Brightness alone cannot do this: a lit cheek is
  // as bright as the sky behind it, so a luminance flood walks in through the
  // face and eats whole rows. Colour can, because the sky is blue and skin,
  // hair and collar are not, however brightly lit.
  const rgb = (i) => [px[i * 3], px[i * 3 + 1], px[i * 3 + 2]]
  const border = []
  for (let i = 0; i < GRID; i++) {
    border.push(i, (GRID - 1) * GRID + i, i * GRID, i * GRID + GRID - 1)
  }
  // Median, not mean, so a shoulder running off the edge cannot drag it.
  const backdrop = [0, 1, 2].map((k) => {
    const channel = border.map((i) => rgb(i)[k]).sort((a, b) => a - b)
    return channel[channel.length >> 1]
  })
  const apart = (i) => Math.hypot(...rgb(i).map((v, k) => v - backdrop[k]))

  const TOLERANCE = c.tolerance ?? 80
  const bg = new Uint8Array(GRID * GRID)
  const queue = []
  const seed = (i) => { if (!bg[i] && apart(i) < TOLERANCE) { bg[i] = 1; queue.push(i) } }
  for (let i = 0; i < GRID; i++) {
    seed(i); seed((GRID - 1) * GRID + i); seed(i * GRID); seed(i * GRID + GRID - 1)
  }
  while (queue.length) {
    const i = queue.pop(), x = i % GRID, y = (i / GRID) | 0
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy
      if (nx < 0 || ny < 0 || nx >= GRID || ny >= GRID) continue
      seed(ny * GRID + nx)
    }
  }

  // Drop small islands, so a stray patch of backdrop does not read as a shape.
  const seen = new Uint8Array(GRID * GRID)
  for (let start = 0; start < bg.length; start++) {
    if (seen[start] || bg[start]) continue
    const stack = [start], island = []
    seen[start] = 1
    while (stack.length) {
      const i = stack.pop()
      island.push(i)
      const x = i % GRID, y = (i / GRID) | 0
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy
        if (nx < 0 || ny < 0 || nx >= GRID || ny >= GRID) continue
        const j = ny * GRID + nx
        if (!seen[j] && !bg[j]) { seen[j] = 1; stack.push(j) }
      }
    }
    if (island.length < 16) for (const i of island) bg[i] = 1
  }

  // The silhouette must be one piece with no row missing out of its middle.
  // Both ways this has failed before were the flood walking into the subject:
  // once slicing the face in two, once shaving the shoulders off the sides.
  const rows = []
  for (let y = 0; y < GRID; y++) {
    let n = 0
    for (let x = 0; x < GRID; x++) if (!bg[y * GRID + x]) n++
    rows.push(n)
  }
  const first = rows.findIndex((n) => n > 0)
  const last = rows.length - 1 - [...rows].reverse().findIndex((n) => n > 0)
  const hollow = rows.slice(first, last + 1).findIndex((n) => n === 0)
  if (first < 0) throw new Error('avatar: the mask is empty, tolerance is too high')
  if (hollow >= 0) throw new Error(`avatar: row ${first + hollow} is empty inside the silhouette, tolerance is too low`)
  const reached = new Uint8Array(GRID * GRID)
  const walk = [bg.findIndex((v) => !v)]
  reached[walk[0]] = 1
  let size = 0
  while (walk.length) {
    const i = walk.pop(); size++
    const x = i % GRID, y = (i / GRID) | 0
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy
      if (nx < 0 || ny < 0 || nx >= GRID || ny >= GRID) continue
      const j = ny * GRID + nx
      if (!reached[j] && !bg[j]) { reached[j] = 1; walk.push(j) }
    }
  }
  const total = bg.reduce((n, v) => n + (v ? 0 : 1), 0)
  if (size !== total) throw new Error(`avatar: the silhouette is in more than one piece (${size} of ${total} cells connected)`)


  // Restretch across the subject alone. Measured against the whole crop the
  // backdrop eats most of the range and the face comes out as one flat mass.
  const subject = lum.filter((_, i) => !bg[i]).sort((a, b) => a - b)
  if (subject.length > 20) {
    const slo = subject[Math.floor(subject.length * 0.04)]
    const shi = subject[Math.floor(subject.length * 0.96)]
    for (let i = 0; i < norm.length; i++) {
      norm[i] = Math.max(0, Math.min(1, (lum[i] - slo) / Math.max(0.001, shi - slo)))
    }
  }
  return { norm, bg }
}

// 1..6 for the subject, 0 for the backdrop. Dark mode keeps the photo's own
// direction (bright skin, dim hair); light mode flips it.
const avatarLevel = (v, isBackdrop, theme) =>
  isBackdrop ? 0 : Math.max(1, Math.min(6, Math.round((theme === 'dark' ? v : 1 - v) * 5) + 1))

/* ── Icons ────────────────────────────────────────────────────────────── */

function icon(slug) {
  const key = 'si' + slug.charAt(0).toUpperCase() + slug.slice(1).toLowerCase()
  const found = simpleIcons[key]
  return found?.path ? { path: found.path, hex: '#' + found.hex } : null
}
// Used when simple-icons has no logo: a simple line glyph, not a wrong one.
const lineIcon = (t) =>
  `<g stroke="${ACCENT(t)}" stroke-width="1.7" fill="none" stroke-linecap="round" stroke-linejoin="round" transform="scale(0.0234)"><rect x="128" y="128" width="768" height="768" rx="120"/><path d="M360 420 L264 512 L360 604"/><path d="M664 420 L760 512 L664 604"/><path d="M576 356 L448 668"/></g>`

/* ── Cards ────────────────────────────────────────────────────────────── */

const W = 1280, HALF = 630

async function headerCard(theme, avatar) {
  const t = THEMES[theme]
  const shades = avatarRamp(theme)
  const h = 420

  // Left: the face.
  const cell = 7.8, gap = 1.1, size = cell - gap
  const ax = 46, ay = 54
  let face = ''
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const lv = avatarLevel(avatar.norm[y * GRID + x], avatar.bg[y * GRID + x], theme)
      if (lv <= 0) continue
      const delay = r2(0.25 + (x + y) * 0.016 + Math.abs(x - GRID / 2) * 0.004)
      face += `<rect class="an pop" x="${r2(ax + x * cell)}" y="${r2(ay + y * cell)}" width="${r2(size)}" height="${r2(size)}" rx="1.5" fill="${shades[lv]}" style="animation-delay:${delay}s"/>`
    }
  }

  // Right: the name on a contribution grid.
  const gx = 470, gy = 74, cols = 44, rows = 11, gc = 17.4, gs = gc - 2.6
  const { cells, width: nw, height: nh } = pixelCells(config.displayName)
  const offX = Math.max(0, Math.floor((cols - nw) / 2))
  const offY = Math.floor((rows - nh) / 2)
  const nameSet = new Set(cells.map((c) => `${c.x + offX},${c.y + offY}`))

  let seed = 7919
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
  let grid = ''
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const key = `${x},${y}`
      const px = gx + x * gc, py = gy + y * gc
      const r = rand()
      // Keep the scatter dim: the name has to read against it.
      const base = r > 0.93 ? 2 : r > 0.78 ? 1 : 0
      grid += `<rect class="an pop" x="${r2(px)}" y="${r2(py)}" width="${r2(gs)}" height="${r2(gs)}" rx="3" fill="${t.ramp[base]}" style="animation-delay:${r2(0.2 + x * 0.012 + y * 0.03)}s"/>`
      if (nameSet.has(key)) {
        grid += `<rect class="an fade" x="${r2(px)}" y="${r2(py)}" width="${r2(gs)}" height="${r2(gs)}" rx="3" fill="${t.ramp[4]}" style="animation-delay:${r2(1.1 + (x - offX) * 0.05)}s"/>`
      }
    }
  }
  const gw = cols * gc
  const sweepRect = `<g class="an swp" style="animation-delay:1.1s"><rect x="${gx}" y="${gy - 6}" width="90" height="${rows * gc + 12}" fill="url(#sw)"/></g>`
  const defs = `<linearGradient id="sw" x1="0" x2="1"><stop offset="0" stop-color="${ACCENT(t)}" stop-opacity="0"/><stop offset=".5" stop-color="${theme === 'dark' ? '#FFFFFF' : ACCENT(t)}" stop-opacity=".5"/><stop offset="1" stop-color="${ACCENT(t)}" stop-opacity="0"/></linearGradient>`

  const role = config.role, loc = config.location
  const text = `
<text class="t an fade" x="${gx + 2}" y="${gy + rows * gc + 46}" font-size="21" font-weight="700" style="animation-delay:2.1s">${esc(role)}</text>
<text class="d an fade" x="${gx + 2}" y="${gy + rows * gc + 76}" font-size="18" style="animation-delay:2.3s">${esc(loc)}</text>`

  await card({
    name: 'header', w: W, h, theme, period: 13,
    chars: role + loc, defs,
    body: face + grid + sweepRect + text,
  })
  return { gw }
}

async function aboutCard(theme) {
  const t = THEMES[theme]
  const rows = config.about
  const rowH = 62, top = 92
  const h = top + rows.length * rowH + 34
  const x = 64
  // A short hash per line, derived from its own text: stable across renders.
  const hash = (s) => {
    let v = 2166136261
    for (const ch of s) { v ^= ch.charCodeAt(0); v = Math.imul(v, 16777619) }
    return (v >>> 0).toString(16).padStart(8, '0').slice(0, 7)
  }
  const lineLen = rows.length * rowH - rowH + 2
  let body = `
<text class="d an fade" x="${x}" y="54" font-size="17" style="animation-delay:.2s">$ git log --graph --oneline</text>
<path class="an drw" d="M${x + 7} ${top} L${x + 7} ${top + lineLen}" stroke="${t.ramp[2]}" stroke-width="2.4" fill="none" style="--len:${lineLen};animation-delay:.5s"/>`
  rows.forEach((row, i) => {
    const y = top + i * rowH
    const d = r2(0.75 + i * 0.42)
    body += `
<rect class="an pop" x="${x}" y="${y - 7}" width="15" height="15" rx="3.5" fill="${i === 0 ? ACCENT(t) : t.ramp[2]}" style="animation-delay:${d}s"/>
<text class="m an fade" x="${x + 36}" y="${y + 6}" font-size="17" font-weight="700" style="animation-delay:${r2(d + 0.1)}s">${hash(row.message)}</text>
<text class="t an fade" x="${x + 134}" y="${y + 6}" font-size="17" style="animation-delay:${r2(d + 0.16)}s">${esc(row.message)}</text>
<text class="d an fade" x="${W - 64}" y="${y + 6}" font-size="15" text-anchor="end" style="animation-delay:${r2(d + 0.22)}s">${esc(row.date)}</text>`
    if (i === 0) {
      const msgW = row.message.length * 10.2
      body += `<text class="d an fade" x="${x + 134 + msgW + 14}" y="${y + 6}" font-size="15" style="animation-delay:${r2(d + 0.3)}s">(HEAD -&gt; main)</text>`
    }
  })
  const chars = rows.map((r) => r.message + r.date + hash(r.message)).join('') + '$ git log --graph --onelineHEAD -> main()'
  await card({ name: 'about', w: W, h, theme, period: 12.5, chars, body })
}

async function stackCard(theme) {
  const t = THEMES[theme]
  const items = config.stack.slice(0, 16)
  const per = 8, rows = Math.ceil(items.length / per)
  const pad = 50, gapX = 12, gapY = 14
  const tileW = (W - pad * 2 - gapX * (per - 1)) / per
  const tileH = 108, top = 86
  const h = top + rows * tileH + (rows - 1) * gapY + 34
  let body = `<text class="d an fade" x="${pad}" y="52" font-size="17" style="animation-delay:.2s">// stack</text>`
  items.forEach((item, i) => {
    const col = i % per, row = Math.floor(i / per)
    const x = pad + col * (tileW + gapX), y = top + row * (tileH + gapY)
    const ic = icon(item.icon)
    const d = r2(0.3 + i * 0.09)
    const glyph = ic
      ? `<g transform="translate(${r2(x + tileW / 2 - 17)},${y + 24}) scale(0.708)"><path d="${ic.path}" fill="${ACCENT(t)}"/></g>`
      : `<g transform="translate(${r2(x + tileW / 2 - 17)},${y + 24})">${lineIcon(t)}</g>`
    body += `
<g class="an flip" style="animation-delay:${d}s">
<rect x="${r2(x)}" y="${y}" width="${r2(tileW)}" height="${tileH}" rx="12" fill="${t.ramp[0]}" stroke="${t.border}" stroke-width="1.5"/>
${glyph}
<text class="t" x="${r2(x + tileW / 2)}" y="${y + 88}" font-size="13" text-anchor="middle">${esc(item.name)}</text>
</g>`
  })
  await card({ name: 'stack', w: W, h, theme, period: 13.7, chars: items.map((i) => i.name).join('') + '// stack', body })
}

async function statsCard(theme) {
  const t = THEMES[theme]
  const s = data.stats
  const items = [
    { label: 'commits', value: s.commits }, { label: 'PRs', value: s.pullRequests },
    { label: 'issues', value: s.issues }, { label: 'stars', value: s.stars }, { label: 'repos', value: s.repos },
  ]
  const h = 330, pad = 46, top = 86, floor = h - 58
  const colW = (HALF - pad * 2) / items.length
  const maxH = floor - top - 30
  // Log scale, so a tower of 7 is still visible beside a tower of 700.
  const scale = (v) => Math.max(0.1, Math.log10(Math.max(1, v) + 1) / Math.log10(Math.max(...items.map((i) => i.value)) + 1))
  const blockH = 13, blockGap = 3
  let body = `<text class="d an fade" x="${pad}" y="52" font-size="17" style="animation-delay:.2s">// stats</text>`
  items.forEach((item, i) => {
    const cx = pad + colW * i + colW / 2
    const bw = Math.min(54, colW - 16)
    const count = Math.max(1, Math.round((scale(item.value) * maxH) / (blockH + blockGap)))
    for (let b = 0; b < count; b++) {
      const y = floor - (b + 1) * (blockH + blockGap)
      // A zero gets one empty block, so it does not read as a short tower.
      const shade = item.value === 0 ? t.ramp[0] : t.ramp[Math.min(4, 1 + Math.floor((b / count) * 3.4))]
      body += `<rect class="an rise" x="${r2(cx - bw / 2)}" y="${r2(y)}" width="${r2(bw)}" height="${blockH}" rx="3" fill="${shade}" style="animation-delay:${r2(0.35 + i * 0.17 + b * 0.05)}s"/>`
    }
    const topY = floor - count * (blockH + blockGap)
    body += `
<text class="t an fade" x="${r2(cx)}" y="${r2(topY - 12)}" font-size="19" font-weight="700" text-anchor="middle" style="animation-delay:${r2(0.6 + i * 0.17)}s">${item.value}</text>
<text class="d an fade" x="${r2(cx)}" y="${floor + 26}" font-size="14" text-anchor="middle" style="animation-delay:${r2(0.65 + i * 0.17)}s">${esc(item.label)}</text>`
  })
  const chars = items.map((i) => i.label + i.value).join('') + '// stats' + SAMPLE_CHARS
  await card({ usesData: true, name: 'stats', w: HALF, h, theme, period: 11.3, chars, body })
}

async function languagesCard(theme) {
  const t = THEMES[theme]
  const h = 330, pad = 46, top = 84
  const langs = data.languages.slice(0, 5)
  const palette = langs.map((_, i) => LANG_SCALE[theme][Math.min(LANG_SCALE[theme].length - 1, i)])
  // 100 squares, one per percent, filled in reading order.
  const counts = langs.map((l) => Math.round(l.percent))
  let total = counts.reduce((a, b) => a + b, 0)
  while (total > 100) { counts[counts.indexOf(Math.max(...counts))]--; total-- }
  while (total < 100 && counts.length) { counts[0]++; total++ }
  const owner = []
  counts.forEach((c, i) => { for (let k = 0; k < c; k++) owner.push(i) })

  const cell = 19.4, size = cell - 3.4
  let body = `<text class="d an fade" x="${pad}" y="52" font-size="17" style="animation-delay:.2s">// languages</text>`
  for (let i = 0; i < 100; i++) {
    const x = pad + (i % 10) * cell, y = top + Math.floor(i / 10) * cell
    body += `<rect class="an pop" x="${r2(x)}" y="${r2(y)}" width="${r2(size)}" height="${r2(size)}" rx="3" fill="${palette[owner[i]] ?? t.ramp[0]}" style="animation-delay:${r2(0.3 + i * 0.016)}s"/>`
  }
  const lx = pad + 10 * cell + 34
  langs.forEach((l, i) => {
    const y = top + 16 + i * 32
    body += `
<rect class="an pop" x="${lx}" y="${y - 11}" width="14" height="14" rx="3" fill="${palette[i]}" style="animation-delay:${r2(1.9 + i * 0.1)}s"/>
<text class="t an fade" x="${lx + 24}" y="${y}" font-size="14" style="animation-delay:${r2(1.95 + i * 0.1)}s">${esc(l.name)}</text>
<text class="d an fade" x="${HALF - pad}" y="${y}" font-size="14" text-anchor="end" style="animation-delay:${r2(2 + i * 0.1)}s">${counts[i]}%</text>`
  })
  const chars = langs.map((l) => l.name).join('') + '0123456789%// languages' + SAMPLE_CHARS
  await card({ usesData: true, name: 'languages', w: HALF, h, theme, period: 12.1, chars, body })
}

async function streakCard(theme, profile) {
  const t = THEMES[theme]
  const days = profile.calendar.days
  const weeks = []
  // Align to columns of seven, starting on the first day's weekday.
  let week = new Array(new Date(days[0].date + 'T00:00:00Z').getUTCDay()).fill(null)
  for (const d of days) {
    week.push(d)
    if (week.length === 7) { weeks.push(week); week = [] }
  }
  if (week.length) { while (week.length < 7) week.push(null); weeks.push(week) }

  const pad = 54, top = 92, cell = 15.6, size = cell - 3
  const gw = weeks.length * cell
  const h = top + 7 * cell + 120
  const max = Math.max(1, ...days.map((d) => d.count))
  const level = (c) => (c === 0 ? 0 : c >= max * 0.6 ? 4 : c >= max * 0.35 ? 3 : c >= max * 0.15 ? 2 : 1)

  const longest = profile.streaks.longest
  const inStreak = new Set()
  if (longest.start && longest.end) {
    for (const d of days) if (d.date >= longest.start && d.date <= longest.end) inStreak.add(d.date)
  }
  const streakOrder = [...inStreak].sort()

  let body = `<text class="d an fade" x="${pad}" y="52" font-size="17" style="animation-delay:.2s">// ${profile.label.toLowerCase()} — @${profile.username} — ${profile.calendar.from} .. ${profile.calendar.to}</text>`
  weeks.forEach((wk, wi) => {
    wk.forEach((d, di) => {
      if (!d) return
      const x = pad + wi * cell, y = top + di * cell
      body += `<rect class="an pop" x="${r2(x)}" y="${r2(y)}" width="${r2(size)}" height="${r2(size)}" rx="2.6" fill="${t.ramp[level(d.count)]}" style="animation-delay:${r2(0.25 + wi * 0.011)}s"/>`
      const idx = streakOrder.indexOf(d.date)
      if (idx >= 0) {
        body += `<rect class="an fade" x="${r2(x)}" y="${r2(y)}" width="${r2(size)}" height="${r2(size)}" rx="2.6" fill="${theme === 'dark' ? '#FFFFFF' : '#000000'}" style="animation-delay:${r2(1.5 + idx * 0.1)}s"/>`
      }
    })
  })

  const sx = pad + gw + 48
  const cur = profile.streaks.current
  const panel = [
    { k: 'contributions', v: String(profile.calendar.total) },
    { k: 'current streak', v: `${cur.length} d` },
    { k: 'longest streak', v: `${longest.length} d` },
  ]
  panel.forEach((p, i) => {
    const y = top + 26 + i * 54
    body += `
<text class="t an fade" x="${r2(sx)}" y="${y}" font-size="26" font-weight="700" style="animation-delay:${r2(0.8 + i * 0.15)}s">${esc(p.v)}</text>
<text class="d an fade" x="${r2(sx)}" y="${y + 20}" font-size="13" style="animation-delay:${r2(0.85 + i * 0.15)}s">${esc(p.k)}</text>`
  })
  if (longest.start) {
    body += `<text class="d an fade" x="${pad}" y="${top + 7 * cell + 40}" font-size="14" style="animation-delay:2.4s">longest streak ${esc(longest.start)} to ${esc(longest.end)}</text>`
  }
  // Legend.
  const ly = top + 7 * cell + 74
  body += `<text class="d an fade" x="${pad}" y="${ly + 12}" font-size="13" style="animation-delay:2.5s">less</text>`
  t.ramp.forEach((c, i) => {
    body += `<rect class="an pop" x="${pad + 44 + i * 20}" y="${ly}" width="14" height="14" rx="3" fill="${c}" style="animation-delay:${r2(2.55 + i * 0.06)}s"/>`
  })
  body += `<text class="d an fade" x="${pad + 44 + t.ramp.length * 20 + 8}" y="${ly + 12}" font-size="13" style="animation-delay:2.9s">more</text>`

  const chars = '0123456789 dlessmorecontributinsurgk.toaey/-@' + profile.label.toLowerCase() + profile.username + profile.calendar.from + profile.calendar.to + (longest.start ?? '') + (longest.end ?? '') + SAMPLE_CHARS
  await card({ usesData: true, name: `streak-${profile.id}`, w: W, h, theme, period: profile.id === 'company' ? 14 : 13.1, chars, body })
}

async function projectsHeadingCard(theme) {
  const t = THEMES[theme]
  const h = 108
  let body = `
<text class="t an fade" x="54" y="58" font-size="28" font-weight="700" style="animation-delay:.2s">Projects</text>
<text class="d an fade" x="54" y="84" font-size="15" style="animation-delay:.35s">${config.projects.length} things I work on. Each card is a link.</text>`
  for (let i = 0; i < 18; i++) {
    body += `<rect class="an pop" x="${W - 60 - i * 18}" y="46" width="12" height="12" rx="3" fill="${t.ramp[i % 3 === 0 ? 3 : i % 3 === 1 ? 2 : 1]}" style="animation-delay:${r2(0.4 + i * 0.05)}s"/>`
  }
  await card({ name: 'projects', w: W, h, theme, period: 11.7, chars: `Projects${config.projects.length} things I work on. Each card is a link.`, body })
}

async function projectCard(theme, project, index) {
  const t = THEMES[theme]
  const h = 210, pad = 44
  let body = `
<text class="t an fade" x="${pad}" y="66" font-size="24" font-weight="700" style="animation-delay:.25s">${esc(project.name)}</text>
<text class="d an fade" x="${pad}" y="100" font-size="15" style="animation-delay:.35s">${esc(project.description)}</text>
<circle class="an pop" cx="${pad + 6}" cy="${h - 54}" r="6" fill="${ACCENT(t)}"/>
<text class="d an fade" x="${pad + 20}" y="${h - 49}" font-size="14" style="animation-delay:.5s">${esc(project.language)}</text>`
  let tx = pad
  project.tags.forEach((tag, i) => {
    const tw = tag.length * 8.4 + 22
    body += `
<g class="an flip" style="animation-delay:${r2(0.6 + i * 0.12)}s">
<rect x="${r2(tx)}" y="${h - 36}" width="${r2(tw)}" height="26" rx="13" fill="${t.ramp[0]}" stroke="${t.border}" stroke-width="1.4"/>
<text class="d" x="${r2(tx + tw / 2)}" y="${h - 18}" font-size="13" text-anchor="middle">${esc(tag)}</text>
</g>`
    tx += tw + 9
  })
  for (let i = 0; i < 10; i++) {
    body += `<rect class="an pop" x="${HALF - 56 - (i % 5) * 16}" y="${40 + Math.floor(i / 5) * 16}" width="11" height="11" rx="2.6" fill="${t.ramp[(i + index) % 3 === 0 ? 3 : 1]}" style="animation-delay:${r2(0.3 + i * 0.05)}s"/>`
  }
  const chars = project.name + project.description + project.language + project.tags.join('')
  await card({ name: `project-${index + 1}`, w: HALF, h, theme, period: 12.2 + index * 0.4, chars, body })
}

async function linkCard(theme, link, index) {
  const t = THEMES[theme]
  const w = 296, h = 96
  const ic = icon(link.icon)
  const glyph = ic
    ? `<g transform="translate(40,${h / 2 - 15}) scale(0.625)"><path d="${ic.path}" fill="${ACCENT(t)}"/></g>`
    : `<g transform="translate(40,${h / 2 - 15})">${lineIcon(t)}</g>`
  const body = `
<g class="an flip" style="animation-delay:${r2(0.25 + index * 0.14)}s">
<rect x="10" y="10" width="${w - 20}" height="${h - 20}" rx="18" fill="${t.ramp[0]}" stroke="${t.border}" stroke-width="1.5"/>
${glyph}
<text class="t" x="94" y="${h / 2 + 6}" font-size="17" font-weight="700">${esc(link.label)}</text>
</g>`
  await card({ name: `link-${index + 1}`, w, h, theme, period: 10.6 + index * 0.3, chars: link.label, body })
}

async function footerCard(theme) {
  const t = THEMES[theme]
  const h = 150, pad = 54
  const barX = pad, barY = 82, barW = W - pad * 2, cell = 15.2
  const n = Math.floor(barW / cell)
  let body = `<text class="d an fade" x="${pad}" y="52" font-size="18" style="animation-delay:.2s">$ git push origin main</text>`
  for (let i = 0; i < n; i++) {
    body += `<rect class="an pop" x="${r2(barX + i * cell)}" y="${barY}" width="${r2(cell - 3)}" height="${r2(cell - 3)}" rx="3" fill="${t.ramp[i % 4 === 3 ? 3 : 2]}" style="animation-delay:${r2(0.4 + i * 0.019)}s"/>`
  }
  body += `<text class="t an fade" x="${pad}" y="${barY + 48}" font-size="16" font-weight="700" style="animation-delay:2.1s">Everything up-to-date</text>`
  await card({ name: 'footer', w: W, h, theme, period: 13.3, chars: '$ git push origin mainEverything up-to-date', body })
}

/* ── README ───────────────────────────────────────────────────────────── */

// One line per block, with no newlines inside it: GitHub's markdown renderer
// hoists the children out of a <picture> that is split across lines, which
// leaves an empty <picture> and the light card showing in dark mode.
const pic = (name, alt, width) =>
  `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg"><source media="(prefers-color-scheme: light)" srcset="profile/cards/${name}-light.svg"><img alt="${esc(alt)}" src="profile/cards/${name}-light.svg" width="${width}"></picture>`

// Two to a row at 49%. An odd last project stays 49% and centres itself in the
// surrounding div: stretching it to full width would scale its type up with it.
// Past config.projectsShown the rest go behind a fold, so the contact links are
// not nine cards down the page.
function projectRows(projects) {
  const anchor = (project, i) =>
    `<a href="${esc(project.url)}">${pic(`project-${i + 1}`, `${project.name} — ${project.description}`, '49%')}</a>`
  const rowsOf = (list, offset) => {
    const rows = []
    for (let i = 0; i < list.length; i += 2) {
      rows.push(list.slice(i, i + 2).map((project, k) => anchor(project, offset + i + k)).join('\n'))
    }
    return rows.join('\n\n')
  }

  const shown = config.projectsShown ?? projects.length
  if (projects.length <= shown) return rowsOf(projects, 0)

  const rest = projects.length - shown
  return `${rowsOf(projects.slice(0, shown), 0)}

<details>
<summary><b>Show ${rest} more project${rest === 1 ? '' : 's'}</b></summary>
<br/>

${rowsOf(projects.slice(shown), shown)}

</details>`
}

function readme() {
  const p = config.projects
  const l = config.links
  return `<!-- Generated by profile/render.mjs. Edit profile/config.json, not this file. -->
<div align="center">

${pic('header', `${config.fullName} — ${config.role}`, '100%')}

${pic('about', 'About me, as a git log', '100%')}

${pic('stack', 'The tools I work with', '100%')}

${pic('stats', 'Commits, pull requests, issues, stars and repositories', '49%')}
${pic('languages', 'Language split across my repositories', '49%')}

${data.profiles.map((pr) => pic(`streak-${pr.id}`, `${pr.label} contributions as @${pr.username}, a year with the longest streak lit`, '100%')).join('\n\n')}

${pic('projects', 'Projects', '100%')}

${projectRows(p)}

${l.map((link, i) => `<a href="${esc(link.url)}">${pic(`link-${i + 1}`, link.label, '23%')}</a>`).join('\n')}

${pic('footer', 'git push origin main — everything up-to-date', '100%')}

</div>
`
}

/* ── Run ──────────────────────────────────────────────────────────────── */

await rm(CARDS, { recursive: true, force: true })
await mkdir(CARDS, { recursive: true })

const avatar = await avatarCells()
for (const theme of ['light', 'dark']) {
  await headerCard(theme, avatar)
  await aboutCard(theme)
  await stackCard(theme)
  await statsCard(theme)
  await languagesCard(theme)
  for (const profile of data.profiles) await streakCard(theme, profile)
  await projectsHeadingCard(theme)
  for (const [i, project] of config.projects.entries()) await projectCard(theme, project, i)
  for (const [i, link] of config.links.entries()) await linkCard(theme, link, i)
  await footerCard(theme)
}

await writeFile(join(ROOT, 'README.md'), readme())
console.log(`Rendered ${(config.projects.length + config.links.length + 8) * 2} cards${IS_SAMPLE ? ' with SAMPLE data' : ' with real data'}, and wrote README.md.`)
