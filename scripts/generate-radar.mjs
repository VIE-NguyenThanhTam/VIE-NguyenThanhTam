import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_SVG = join(__dirname, '..', 'radar-stats.svg');

const TOKEN = process.env.GITHUB_TOKEN;
const USER = process.env.GITHUB_USER || 'VIE-NguyenThanhTam';
if (!TOKEN) {
  console.error('Missing GITHUB_TOKEN');
  process.exit(1);
}

const now = new Date();
const ago90 = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000).toISOString();
const nowIso = now.toISOString();

const query = `
query($login: String!, $from90: DateTime!, $to90: DateTime!) {
  user(login: $login) {
    repositories(first: 100, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC, orderBy: {field: UPDATED_AT, direction: DESC}) {
      nodes {
        name
        stargazerCount
        forkCount
        diskUsage
        pushedAt
        languages(first: 10, orderBy: {field: SIZE, direction: DESC}) {
          edges {
            size
            node { name }
          }
        }
        defaultBranchRef {
          target {
            ... on Commit {
              history { totalCount }
            }
          }
        }
      }
    }
    lastYear: contributionsCollection {
      totalCommitContributions
      totalIssueContributions
      totalPullRequestContributions
      totalPullRequestReviewContributions
      totalRepositoryContributions
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays { date contributionCount }
        }
      }
    }
    recent90: contributionsCollection(from: $from90, to: $to90) {
      totalCommitContributions
      totalIssueContributions
      totalPullRequestContributions
      totalPullRequestReviewContributions
      totalRepositoryContributions
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays { date contributionCount }
        }
      }
    }
  }
}
`;

const res = await fetch('https://api.github.com/graphql', {
  method: 'POST',
  headers: {
    'Authorization': `Bearer ${TOKEN}`,
    'Content-Type': 'application/json',
    'User-Agent': 'radar-stats-generator',
  },
  body: JSON.stringify({ query, variables: { login: USER, from90: ago90, to90: nowIso } }),
});

if (!res.ok) {
  console.error('GraphQL HTTP error:', res.status, await res.text());
  process.exit(1);
}
const json = await res.json();
if (json.errors?.length) {
  console.error('GraphQL errors:', JSON.stringify(json.errors));
  process.exit(1);
}

const u = json.data.user;
const repos = u.repositories.nodes || [];

const norm = (val, target, min = 0.2, max = 0.96) => {
  const x = Math.max(0, val);
  const t = Math.log1p(x) / Math.log1p(Math.max(1, target));
  return Math.min(max, Math.max(min, min + (max - min) * Math.min(1, t)));
};

const sumLangs = (repoList, langNames) => {
  let bytes = 0;
  for (const r of repoList) {
    for (const edge of r.languages?.edges || []) {
      if (langNames.includes(edge.node.name)) bytes += edge.size;
    }
  }
  return bytes;
};

const totalLangBytes = repoList => {
  let bytes = 0;
  for (const r of repoList) {
    for (const edge of r.languages?.edges || []) bytes += edge.size;
  }
  return bytes;
};

const countLangs = repoList => {
  const s = new Set();
  for (const r of repoList) {
    for (const edge of r.languages?.edges || []) s.add(edge.node.name);
  }
  return s.size;
};

const sumHistoryCommits = repoList =>
  repoList.reduce((acc, r) => acc + (r.defaultBranchRef?.target?.history?.totalCount || 0), 0);

const sumDiskKb = repoList => repoList.reduce((acc, r) => acc + (r.diskUsage || 0), 0);
const sumStarsForks = repoList => repoList.reduce((acc, r) => acc + (r.stargazerCount || 0) + (r.forkCount || 0), 0);

const activeDays = col => {
  let d = 0;
  for (const w of col.contributionCalendar?.weeks || []) {
    for (const day of w.contributionDays || []) {
      if (day.contributionCount > 0) d++;
    }
  }
  return d;
};

const ly = u.lastYear;
const r90 = u.recent90;
const allHistoryCommits = sumHistoryCommits(repos);
const totalCommits = Math.max(allHistoryCommits, ly.totalCommitContributions);
const totalDiskKb = sumDiskKb(repos);
const totalLangCount = countLangs(repos);
const totalContribs = ly.contributionCalendar?.totalContributions || 0;
const lyActiveDays = activeDays(ly);
const r90ActiveDays = activeDays(r90);

// Classify repos for the two overlapping highlight layers
const webRepos = repos.filter(r => {
  const names = (r.languages?.edges || []).map(e => e.node.name);
  return names.includes('HTML') || names.includes('CSS') || /3d|web|book|vat-li/i.test(r.name);
});
const toolRepos = repos.filter(r => {
  const names = (r.languages?.edges || []).map(e => e.node.name);
  return names.includes('TypeScript') || names.includes('Shell') || names.includes('PowerShell') || /fast|neo|cli|tool/i.test(r.name);
});

const webList = webRepos.length ? webRepos : repos;
const toolList = toolRepos.length ? toolRepos : repos;

const totalInteractions = ly.totalIssueContributions + ly.totalPullRequestContributions + ly.totalPullRequestReviewContributions;
const r90Interactions = r90.totalIssueContributions + r90.totalPullRequestContributions + r90.totalPullRequestReviewContributions;

const axes = [
  { label: 'Commits',        rot: 0,       rOff: 22 },
  { label: 'TypeScript / JS',rot: 51.43,   rOff: 22 },
  { label: 'Web / 3D',       rot: 102.86,  rOff: 22 },
  { label: 'Code Volume',    rot: -25.71,  rOff: 24 },
  { label: 'Repos',          rot: 25.71,   rOff: 24 },
  { label: 'Activity',       rot: -102.86, rOff: 22 },
  { label: 'Impact',         rot: -51.43,  rOff: 22 },
];

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const accountVals = [
  norm(totalCommits, 30, 0.35),
  norm(sumLangs(repos, ['TypeScript', 'JavaScript']) / 1024, 2200, 0.35),
  norm((sumLangs(repos, ['HTML', 'CSS', 'GLSL']) + sumLangs(webList, ['JavaScript'])) / 1024, 60, 0.35),
  norm(totalDiskKb, 3500, 0.35),
  norm(repos.length, 5, 0.35),
  norm(lyActiveDays + totalInteractions * 2 + totalContribs * 0.25, 16, 0.35),
  norm(sumStarsForks(repos) * 3 + totalLangCount * 2 + repos.length, 20, 0.35),
];

const webVals = [
  norm(sumHistoryCommits(webList), 25, 0.24, 0.90),
  norm(sumLangs(webList, ['JavaScript', 'TypeScript']) / 1024, 90, 0.24, 0.82),
  norm((sumLangs(webList, ['HTML', 'CSS']) + sumLangs(webList, ['JavaScript'])) / 1024, 40, 0.30, 0.94),
  norm(sumDiskKb(webList), 1800, 0.28, 0.86),
  norm(webList.length, 4, 0.24, 0.72),
  norm(r90ActiveDays + r90Interactions * 2 + (r90.contributionCalendar?.totalContributions || 0) * 0.2, 16, 0.24, 0.78),
  norm(sumStarsForks(webList) * 3 + countLangs(webList) * 2 + webList.length, 16, 0.24, 0.78),
];

const toolVals = [
  norm(sumHistoryCommits(toolList), 25, 0.24, 0.78),
  norm(sumLangs(toolList, ['TypeScript', 'JavaScript']) / 1024, 1800, 0.30, 0.94),
  norm(sumLangs(toolList, ['HTML', 'CSS']) / 1024, 40, 0.22, 0.50),
  norm(sumDiskKb(toolList), 2500, 0.26, 0.88),
  norm(toolList.length, 4, 0.24, 0.72),
  norm(lyActiveDays * 0.75 + totalInteractions * 2 + totalLangBytes(toolList) / (1024 * 400), 16, 0.24, 0.82),
  norm(sumStarsForks(toolList) * 3 + countLangs(toolList) * 2 + toolList.length, 18, 0.24, 0.86),
];

const series = [
  { name: 'Account Total',   color: '#2b64ff', fillOp: 0.24, vals: accountVals },
  { name: 'Web & 3D Focus',  color: '#f01d73', fillOp: 0.28, vals: webVals },
  { name: 'Core Tooling',    color: '#44db46', fillOp: 0.24, vals: toolVals },
];

const W = 760, H = 565;
const cx = 380, cy = 246, R = 174;

const pt = (i, frac, extraR = 0) => {
  const deg = -90 + i * (360 / 7);
  const rad = (deg * Math.PI) / 180;
  const r = R * frac + extraR;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
};
const f = n => n.toFixed(1);

const spokes = axes.map((_, i) => {
  const [x, y] = pt(i, 1);
  return `  <line x1="${cx}" y1="${cy}" x2="${f(x)}" y2="${f(y)}" stroke="#d0d4dc" stroke-width="1" stroke-opacity="0.55" />`;
}).join('\n');

const polygons = series.map(s => {
  const pts = s.vals.map((v, i) => pt(i, v));
  const ptsStr = pts.map(([x, y]) => `${f(x)},${f(y)}`).join(' ');
  const dots = pts.map(([x, y]) =>
    `    <circle cx="${f(x)}" cy="${f(y)}" r="7" fill="${s.color}" filter="url(#dotGlow)" />`
  ).join('\n');
  return `  <g>
    <polygon points="${ptsStr}" fill="${s.color}" fill-opacity="${s.fillOp}" stroke="${s.color}" stroke-width="3" stroke-linejoin="round" />
${dots}
  </g>`;
}).join('\n');

const labels = axes.map((a, i) => {
  const [x, y] = pt(i, 1, a.rOff);
  return `  <text x="${f(x)}" y="${f(y)}" fill="#e2e6ee" font-size="18" font-weight="500" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif" text-anchor="middle" dominant-baseline="central" transform="rotate(${a.rot} ${f(x)} ${f(y)})">${esc(a.label)}</text>`;
}).join('\n');

const legendItems = [
  { name: 'Account Total',  color: '#2b64ff', x: 168 },
  { name: 'Web & 3D Focus', color: '#f01d73', x: 344 },
  { name: 'Core Tooling',   color: '#44db46', x: 526 },
];
const legend = legendItems.map(it =>
  `  <g transform="translate(${it.x}, 498)">
    <circle cx="0" cy="0" r="6" fill="${it.color}" />
    <text x="14" y="0" fill="#c9d1d9" font-size="14" font-weight="500" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif" dominant-baseline="central">${esc(it.name)}</text>
  </g>`
).join('\n');

const codeMb = (totalDiskKb / 1024).toFixed(1);
const footerText = esc(`Live GitHub Stats · ${totalCommits} commits · ${repos.length} public repos · ${codeMb} MB · ${totalLangCount} languages · Auto-synced via GitHub Actions`);

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Live GitHub Developer Radar">
  <defs>
    <filter id="dotGlow" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="1.8" result="blur" />
      <feMerge>
        <feMergeNode in="blur" />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    </filter>
  </defs>
  <rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="16" fill="#16181c" stroke="#2b313a" stroke-width="1.5" />
  <circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="#d0d4dc" stroke-width="1.5" stroke-opacity="0.85" />
${spokes}
${polygons}
${labels}
${legend}
  <text x="${cx}" y="536" fill="#8b949e" font-size="12.5" font-weight="400" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif" text-anchor="middle" dominant-baseline="central">${footerText}</text>
</svg>
`;

writeFileSync(OUT_SVG, svg);
console.log(JSON.stringify({
  user: USER,
  repos: repos.length,
  totalCommits,
  codeMb,
  totalLangCount,
  lyActiveDays,
  accountVals: accountVals.map(v => +v.toFixed(3)),
  webVals: webVals.map(v => +v.toFixed(3)),
  toolVals: toolVals.map(v => +v.toFixed(3)),
}, null, 2));
