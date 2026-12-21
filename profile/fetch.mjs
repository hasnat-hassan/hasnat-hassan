// Reads public GitHub data for the configured accounts and writes
// profile/data/github.json. With no GITHUB_TOKEN it prints a message and exits
// 0, so render.mjs falls back to sample data.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const config = JSON.parse(await readFile(join(HERE, 'config.json'), 'utf8'))
const token = process.env.GITHUB_TOKEN

if (!token) {
  console.log('No GITHUB_TOKEN set. Skipping fetch; render.mjs will use sample data.')
  process.exit(0)
}

async function gql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'profile-cards',
    },
    body: JSON.stringify({ query, variables }),
  })
  if (!res.ok) throw new Error(`GitHub API ${res.status}: ${await res.text()}`)
  const body = await res.json()
  if (body.errors) throw new Error(JSON.stringify(body.errors))
  if (!body.data?.user) throw new Error(`No such user: ${variables.login}`)
  return body.data.user
}

const OWNER_QUERY = `
query ($login: String!, $from: DateTime!, $to: DateTime!) {
  user(login: $login) {
    followers { totalCount }
    repositories(first: 100, ownerAffiliations: OWNER, isFork: false, orderBy: { field: STARGAZERS, direction: DESC }) {
      totalCount
      nodes {
        stargazerCount
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges { size node { name color } }
        }
      }
    }
    pullRequests { totalCount }
    issues { totalCount }
    contributionsCollection(from: $from, to: $to) { totalCommitContributions }
  }
}`

const CALENDAR_QUERY = `
query ($login: String!, $from: DateTime!, $to: DateTime!) {
  user(login: $login) {
    contributionsCollection(from: $from, to: $to) {
      totalCommitContributions
      restrictedContributionsCount
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount } }
      }
    }
  }
}`

function streaks(list) {
  let longest = { length: 0, start: null, end: null }
  let run = { length: 0, start: null, end: null }
  for (const day of list) {
    if (day.count > 0) {
      if (run.length === 0) run.start = day.date
      run.length += 1
      run.end = day.date
      if (run.length > longest.length) longest = { ...run }
    } else {
      run = { length: 0, start: null, end: null }
    }
  }
  // The current streak may still be open today, or have ended yesterday.
  const current = { length: 0, start: null, end: null }
  for (let i = list.length - 1; i >= 0; i--) {
    const day = list[i]
    if (day.count > 0) {
      current.length += 1
      current.start = day.date
      if (!current.end) current.end = day.date
    } else if (i === list.length - 1) {
      continue // today has no contributions yet; keep looking back
    } else break
  }
  return { longest, current }
}

const to = new Date()
const from = new Date(to.getTime() - 364 * 24 * 60 * 60 * 1000)
const window = { from: from.toISOString(), to: to.toISOString() }

// Stats and languages come from the account this profile belongs to.
const owner = await gql(OWNER_QUERY, { login: config.username, ...window })

const bytes = new Map()
for (const repo of owner.repositories.nodes) {
  for (const edge of repo.languages.edges) {
    const prev = bytes.get(edge.node.name) ?? { size: 0, color: edge.node.color }
    bytes.set(edge.node.name, { size: prev.size + edge.size, color: prev.color ?? edge.node.color })
  }
}
const totalBytes = [...bytes.values()].reduce((a, b) => a + b.size, 0)
const languages = [...bytes.entries()]
  .map(([name, v]) => ({ name, size: v.size, color: v.color ?? '#888888', percent: totalBytes ? (v.size / totalBytes) * 100 : 0 }))
  .sort((a, b) => b.size - a.size)

// One calendar per account, so work split across accounts is both visible.
const accounts = config.accounts?.length
  ? config.accounts
  : [{ id: 'personal', label: 'Personal', username: config.username }]

const profiles = []
for (const account of accounts) {
  const user = await gql(CALENDAR_QUERY, { login: account.username, ...window })
  const cc = user.contributionsCollection
  const days = cc.contributionCalendar.weeks
    .flatMap((w) => w.contributionDays)
    .map((d) => ({ date: d.date, count: d.contributionCount }))
  profiles.push({
    id: account.id,
    label: account.label,
    username: account.username,
    calendar: {
      total: cc.contributionCalendar.totalContributions,
      private: cc.restrictedContributionsCount,
      commits: cc.totalCommitContributions,
      from: days[0]?.date ?? null,
      to: days[days.length - 1]?.date ?? null,
      days,
    },
    streaks: streaks(days),
  })
}

const data = {
  generatedAt: new Date().toISOString(),
  username: config.username,
  sample: false,
  stats: {
    commits: owner.contributionsCollection.totalCommitContributions,
    pullRequests: owner.pullRequests.totalCount,
    issues: owner.issues.totalCount,
    stars: owner.repositories.nodes.reduce((a, r) => a + r.stargazerCount, 0),
    repos: owner.repositories.totalCount,
    followers: owner.followers.totalCount,
  },
  languages,
  profiles,
}

await mkdir(join(HERE, 'data'), { recursive: true })
await writeFile(join(HERE, 'data', 'github.json'), JSON.stringify(data, null, 2))
console.log(
  `Wrote profile/data/github.json — ${languages.length} languages; ` +
    profiles.map((p) => `${p.username}: ${p.calendar.total} contributions (${p.calendar.private} private), longest streak ${p.streaks.longest.length}d`).join('; '),
)
