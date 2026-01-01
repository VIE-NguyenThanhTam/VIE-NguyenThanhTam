import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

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
  { label: 'Commits',         rot: 0,       rOff: 18 },
  { label: 'TypeScript / JS', rot: 51.43,   rOff: 18 },
  { label: 'Web / 3D',        rot: 102.86,  rOff: 18 },
  { label: 'Code Volume',     rot: -25.71,  rOff: 20 },
  { label: 'Repos',           rot: 25.71,   rOff: 20 },
  { label: 'Activity',        rot: -102.86, rOff: 18 },
  { label: 'Impact',          rot: -51.43,  rOff: 18 },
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

const codeMb = (totalDiskKb / 1024).toFixed(1);
const topRepos = repos
  .filter(r => r.name !== USER)
  .slice(0, 2)
  .map(r => `${USER}/${r.name}`);
const otherCount = Math.max(0, repos.length - topRepos.length);

const THEMES = {
  dark: {
    file: 'radar-stats-dark.svg',
    text: '#e6edf3',
    muted: '#8b949e',
    link: '#58a6ff',
    divider: '#30363d',
    ring: '#8b949e',
    ringOp: '0.65',
    spokeOp: '0.38',
    blue: '#2f81f7',
    magenta: '#f01d73',
    green: '#3fb950',
  },
  light: {
    file: 'radar-stats-light.svg',
    text: '#1f2328',
    muted: '#656d76',
    link: '#0969da',
    divider: '#d0d7de',
    ring: '#656d76',
    ringOp: '0.65',
    spokeOp: '0.35',
    blue: '#0969da',
    magenta: '#d91b68',
    green: '#1a7f37',
  },
};

const W = 860, H = 360;
const cx = 630, cy = 182, R = 128;
const font = `-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif`;

const pt = (i, frac, extraR = 0) => {
  const deg = -90 + i * (360 / 7);
  const rad = (deg * Math.PI) / 180;
  const r = R * frac + extraR;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
};
const f = n => n.toFixed(1);

function buildSvg(theme) {
  const series = [
    { name: 'Account Total',  color: theme.blue,    fillOp: 0.22, vals: accountVals },
    { name: 'Web & 3D Focus', color: theme.magenta, fillOp: 0.26, vals: webVals },
    { name: 'Core Tooling',   color: theme.green,   fillOp: 0.22, vals: toolVals },
  ];

  const spokes = axes.map((_, i) => {
    const [x, y] = pt(i, 1);
    return `  <line x1="${cx}" y1="${cy}" x2="${f(x)}" y2="${f(y)}" stroke="${theme.ring}" stroke-width="1" stroke-opacity="${theme.spokeOp}" />`;
  }).join('\n');

  const polygons = series.map(s => {
    const pts = s.vals.map((v, i) => pt(i, v));
    const ptsStr = pts.map(([x, y]) => `${f(x)},${f(y)}`).join(' ');
    const dots = pts.map(([x, y]) =>
      `    <circle cx="${f(x)}" cy="${f(y)}" r="5.5" fill="${s.color}" filter="url(#dotGlow)" />`
    ).join('\n');
    return `  <g>
    <polygon points="${ptsStr}" fill="${s.color}" fill-opacity="${s.fillOp}" stroke="${s.color}" stroke-width="2.4" stroke-linejoin="round" />
${dots}
  </g>`;
  }).join('\n');

  const labels = axes.map((a, i) => {
    const [x, y] = pt(i, 1, a.rOff);
    return `  <text x="${f(x)}" y="${f(y)}" fill="${theme.text}" font-size="13.5" font-weight="500" font-family="${font}" text-anchor="middle" dominant-baseline="central" transform="rotate(${a.rot} ${f(x)} ${f(y)})">${esc(a.label)}</text>`;
  }).join('\n');

  const repoLines = topRepos.map((repo, idx) =>
    `  <text x="42" y="${88 + idx * 24}" fill="${theme.link}" font-size="14" font-weight="600" font-family="${font}">${esc(repo)}</text>`
  ).join('\n');

  const andOther = otherCount > 0
    ? `  <text x="42" y="${88 + topRepos.length * 24}" fill="${theme.text}" font-size="14" font-weight="400" font-family="${font}">and ${otherCount} other ${otherCount === 1 ? 'repository' : 'repositories'}</text>`
    : '';

  const legendY0 = 196;
  const legendItems = series.map((s, idx) => `
  <g transform="translate(20, ${legendY0 + idx * 26})">
    <circle cx="5" cy="0" r="5" fill="${s.color}" />
    <text x="20" y="0" fill="${theme.text}" font-size="13.5" font-weight="500" font-family="${font}" dominant-baseline="central">${esc(s.name)}</text>
  </g>`).join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Activity and Skill Overview">
  <defs>
    <filter id="dotGlow" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="1.4" result="blur" />
      <feMerge>
        <feMergeNode in="blur" />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    </filter>
  </defs>

  <!-- Left column: GitHub-native Activity & Skill Overview -->
  <text x="16" y="34" fill="${theme.text}" font-size="15" font-weight="600" font-family="${font}">Activity &amp; Skill Overview</text>
  <g transform="translate(16, 61)" fill="${theme.muted}">
    <path fill-rule="evenodd" d="M2 2.5A2.5 2.5 0 0 1 4.5 0h8.75a.75.75 0 0 1 .75.75v12.5a.75.75 0 0 1-.75.75h-2.5a.75.75 0 0 1 0-1.5h1.75v-2h-8a1 1 0 0 0-.714 1.7.75.75 0 1 1-1.072 1.05A2.495 2.495 0 0 1 2 11.5Zm10.5-1h-8a1 1 0 0 0-1 1v6.708A2.486 2.486 0 0 1 4.5 9h8ZM5 12.25a.25.25 0 0 1 .25-.25h3.5a.25.25 0 0 1 .25.25v3.25a.25.25 0 0 1-.4.2l-1.45-1.087a.249.249 0 0 0-.3 0L5.4 15.7a.25.25 0 0 1-.4-.2Z" />
  </g>
  <text x="42" y="66" fill="${theme.text}" font-size="14" font-weight="400" font-family="${font}">Active repositories</text>
${repoLines}
${andOther}

  <text x="16" y="164" fill="${theme.muted}" font-size="13" font-weight="400" font-family="${font}">${esc(`${totalCommits} commits · ${repos.length} public repos · ${codeMb} MB · ${totalLangCount} languages`)}</text>
${legendItems}
  <text x="16" y="330" fill="${theme.muted}" font-size="12" font-weight="400" font-family="${font}">Auto-synced via GitHub Actions</text>

  <!-- Center hairline divider matching GitHub's native Activity overview -->
  <line x1="398" y1="20" x2="398" y2="340" stroke="${theme.divider}" stroke-width="1" />

  <!-- Right column: 7-axis neon radar -->
  <circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="${theme.ring}" stroke-width="1.35" stroke-opacity="${theme.ringOp}" />
${spokes}
${polygons}
${labels}
</svg>
`;
}

for (const theme of Object.values(THEMES)) {
  writeFileSync(join(ROOT, theme.file), buildSvg(theme));
}

console.log(JSON.stringify({
  user: USER,
  repos: repos.length,
  totalCommits,
  codeMb,
  totalLangCount,
  topRepos,
  otherCount,
}, null, 2));
