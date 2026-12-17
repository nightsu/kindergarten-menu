#!/usr/bin/env node
/**
 * Open-source hygiene gate (`pnpm run check:hygiene`, run inside `pnpm check` and CI).
 *
 * Verifies:
 *  1. No forbidden runtime/secret/PII files (`.env` other than `.env.example`,
 *     `*.db*`, `data/`, `backups/`, `fixtures/local/`) are tracked or untracked-unignored.
 *  2. No real server IP literals or real (non-placeholder) ICP/PSB filing numbers
 *     exist in tracked or candidate repository files.
 *  3. `.dockerignore` excludes `.env`, `data/`, `backups/`, and `fixtures/local/`.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const FORBIDDEN_PATH_RULES = [
  {
    label: 'secret .env file',
    test: (relPath) => {
      const base = path.posix.basename(relPath);
      return (base === '.env' || base.startsWith('.env.')) && base !== '.env.example';
    },
  },
  {
    label: 'SQLite database file',
    test: (relPath) => /\.(db|db-wal|db-shm|sqlite|sqlite3)$/i.test(relPath),
  },
  {
    label: 'runtime data/ directory file',
    test: (relPath) => relPath === 'data' || relPath.startsWith('data/'),
  },
  {
    label: 'backups/ directory file',
    test: (relPath) => relPath === 'backups' || relPath.startsWith('backups/'),
  },
  {
    label: 'private fixtures/local/ file',
    test: (relPath) =>
      relPath === 'fixtures/local' || relPath.startsWith('fixtures/local/'),
  },
];

// Detect real ICP/PSB numbers (ignoring synthetic all-zero placeholders like 00000000)
const REAL_ICP_RE = /[\u4e00-\u9fa5]ICP备(?!0{6,}\b)\d{6,}号/g;
const REAL_PSB_RE = /[\u4e00-\u9fa5]公网安备\s*(?!0{10,}\b)\d{10,}号/g;
// Detect any non-private / non-documentation IPv4 literal (preceded/followed by non-dot/word boundary)
const IPV4_CANDIDATE_RE =
  /(?<![\d.])(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}(?![\d.])/g;

function isAllowedIpv4Literal(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0 || a === 127 || a === 10) return true; // unspecified, loopback, RFC1918 10/8
  if (a === 192 && b === 168) return true; // RFC1918 192.168/16
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918 172.16/12
  if (a === 169 && b === 254) return true; // link-local
  if (a === 192 && b === 0 && c === 2) return true; // RFC5737 TEST-NET-1
  if (a === 198 && b === 51 && c === 100) return true; // RFC5737 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // RFC5737 TEST-NET-3
  if (a >= 224) return true; // multicast / broadcast
  return false;
}

const SKIP_CONTENT_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.ico',
  '.gif',
  '.pdf',
  '.woff',
  '.woff2',
]);

function listCandidateFiles() {
  const tracked = execFileSync('git', ['ls-files', '-z'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
    .split('\0')
    .filter(Boolean);

  const untracked = execFileSync(
    'git',
    ['ls-files', '--others', '--exclude-standard', '-z'],
    {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    },
  )
    .split('\0')
    .filter(Boolean);

  return Array.from(new Set([...tracked, ...untracked])).sort();
}

function checkDockerignore(errors) {
  const dockerignorePath = path.join(REPO_ROOT, '.dockerignore');
  if (!fs.existsSync(dockerignorePath)) {
    errors.push('Missing .dockerignore at repository root.');
    return;
  }

  const lines = fs
    .readFileSync(dockerignorePath, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));

  const requiredPatterns = [
    { name: '.env', match: (l) => l === '.env' || l === '.env*' },
    { name: 'data/', match: (l) => l === 'data' || l === 'data/' },
    { name: 'backups/', match: (l) => l === 'backups' || l === 'backups/' },
    {
      name: 'fixtures/local/',
      match: (l) => l === 'fixtures/local' || l === 'fixtures/local/',
    },
  ];

  for (const req of requiredPatterns) {
    if (!lines.some(req.match)) {
      errors.push(`.dockerignore must exclude ${req.name}`);
    }
  }
}

function checkFiles(files, errors) {
  for (const relPath of files) {
    const normalized = relPath.split(path.sep).join('/');

    for (const rule of FORBIDDEN_PATH_RULES) {
      if (rule.test(normalized)) {
        errors.push(`Forbidden ${rule.label} present in repo: ${normalized}`);
      }
    }

    // Skip this script itself, binary assets, and lockfiles from regex content scans
    if (
      normalized === 'scripts/check-oss-hygiene.mjs' ||
      normalized === 'pnpm-lock.yaml' ||
      normalized.startsWith('.scratch/')
    ) {
      continue;
    }

    const ext = path.extname(normalized).toLowerCase();
    if (SKIP_CONTENT_EXTS.has(ext)) {
      continue;
    }

    const fullPath = path.join(REPO_ROOT, relPath);
    if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
      continue;
    }

    const content = fs.readFileSync(fullPath, 'utf8');
    const checks = [
      { label: 'real ICP filing number', re: REAL_ICP_RE },
      { label: 'real PSB filing number', re: REAL_PSB_RE },
    ];

    for (const check of checks) {
      check.re.lastIndex = 0;
      const match = check.re.exec(content);
      if (match) {
        errors.push(
          `Detected ${check.label} (${match[0]}) in tracked file: ${normalized}`,
        );
      }
    }

    IPV4_CANDIDATE_RE.lastIndex = 0;
    let ipMatch;
    while ((ipMatch = IPV4_CANDIDATE_RE.exec(content)) !== null) {
      const candidate = ipMatch[0];
      if (!isAllowedIpv4Literal(candidate)) {
        errors.push(
          `Detected public IPv4 literal (${candidate}) in tracked file: ${normalized}`,
        );
        break;
      }
    }
  }
}

function main() {
  const errors = [];
  const files = listCandidateFiles();
  checkFiles(files, errors);
  checkDockerignore(errors);

  if (errors.length > 0) {
    console.error('[check-oss-hygiene] FAILED:');
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log(
    `[check-oss-hygiene] OK (${files.length} files scanned, .dockerignore verified).`,
  );
}

main();
