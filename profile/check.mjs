// Guards the two things that have actually broken here:
// a <picture> split across lines (GitHub empties it, and the light card then
// shows in dark mode), and README referring to a card that was not rendered.
import { readFile, readdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const readme = await readFile(join(HERE, '..', 'README.md'), 'utf8')
const onDisk = new Set((await readdir(join(HERE, 'cards'))).filter((f) => f.endsWith('.svg')))

const problems = []

const blocks = readme.match(/<picture>[\s\S]*?<\/picture>/g) ?? []
if (blocks.length === 0) problems.push('README has no <picture> blocks')

for (const [i, block] of blocks.entries()) {
  if (block.includes('\n')) problems.push(`<picture> ${i + 1} spans several lines`)
  const sources = (block.match(/<source /g) ?? []).length
  const imgs = (block.match(/<img /g) ?? []).length
  if (sources !== 2) problems.push(`<picture> ${i + 1} has ${sources} <source>, expected 2`)
  if (imgs !== 1) problems.push(`<picture> ${i + 1} has ${imgs} <img>, expected 1`)
  if (!/alt="[^"]+"/.test(block)) problems.push(`<picture> ${i + 1} has no alt text`)
}

for (const ref of readme.match(/profile\/cards\/[\w-]+\.svg/g) ?? []) {
  const file = ref.split('/').pop()
  if (!onDisk.has(file)) problems.push(`README references ${file}, which was not rendered`)
}

for (const file of onDisk) {
  const svg = await readFile(join(HERE, 'cards', file), 'utf8')
  if (!svg.startsWith('<svg') || !svg.trimEnd().endsWith('</svg>')) problems.push(`${file} is not a complete SVG`)
  if (svg.includes('<script')) problems.push(`${file} contains a script, which GitHub will not run`)
}

if (problems.length) {
  console.error('Profile cards check failed:')
  for (const p of problems) console.error('  - ' + p)
  process.exit(1)
}
console.log(`Checked ${blocks.length} picture blocks and ${onDisk.size} cards. All good.`)
