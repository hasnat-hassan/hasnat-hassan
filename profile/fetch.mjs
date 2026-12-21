// Reads public GitHub data for the configured user and writes profile/data/github.json.
// With no GITHUB_TOKEN it prints a message and exits 0, so render.mjs falls back to sample data.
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

const QUERY = `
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

async function gql(variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'profile-cards',
    },
    body: JSON.stringify({ query: QUERY, variables }),
  })
  if (!res.ok) throw new Error(`GitHub API ${res.status}: ${await res.text()}`)
  const body = await res.json()
  if (body.errors) throw new Error(JSON.stringify(body.errors))
  if (!body.data?.user) throw new Error(`No such user: ${variables.login}`)
  return body.data.user
}

const to = new Date()
const from = new Date(to.getTime() - 364 * 24 * 60 * 60 * 1000)
const user = await gql({ login: config.username, from: from.toISOString(), to: to.toISOString() })

// Languages, summed by byte size across all owned non-fork repos.
const bytes = new Map()
for (const repo of user.repositories.nodes) {
  for (const edge of repo.languages.edges) {
    const prev = bytes.get(edge.node.name) ?? { size: 0, color: edge.node.color }
    bytes.set(edge.node.name, { size: prev.size + edge.size, color: prev.color ?? edge.node.color })
  }
}
const totalBytes = [...bytes.values()].reduce((a, b) => a + b.size, 0)
const languages = [...bytes.entries()]
  .map(([name, v]) => ({ name, size: v.size, color: v.color ?? '#888888', percent: totalBytes ? (v.size / totalBytes) * 100 : 0 }))
  .sort((a, b) => b.size - a.size)

// Flatten the calendar, then walk it for the current and longest streak.
const days = user.contributionsCollection.contributionCalendar.weeks
  .flatMap((w) => w.contributionDays)
  .map((d) => ({ date: d.date, count: d.contributionCount }))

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
  let current = { length: 0, start: null, end: null }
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

const { longest, current } = streaks(days)
const stars = user.repositories.nodes.reduce((a, r) => a + r.stargazerCount, 0)
const cc = user.contributionsCollection

const data = {
  generatedAt: new Date().toISOString(),
  username: config.username,
  sample: false,
  stats: {
    commits: cc.totalCommitContributions,
    pullRequests: user.pullRequests.totalCount,
    issues: user.issues.totalCount,
    stars,
    repos: user.repositories.totalCount,
    followers: user.followers.totalCount,
  },
  languages,
  calendar: {
    total: cc.contributionCalendar.totalContributions,
    private: cc.restrictedContributionsCount,
    from: days[0]?.date ?? null,
    to: days[days.length - 1]?.date ?? null,
    days,
  },
  streaks: { longest, current },
}

await mkdir(join(HERE, 'data'), { recursive: true })
await writeFile(join(HERE, 'data', 'github.json'), JSON.stringify(data, null, 2))
console.log(
  `Wrote profile/data/github.json — ${data.calendar.total} contributions, ` +
    `${data.stats.commits} commits, ${languages.length} languages, longest streak ${longest.length}d.`,
)
