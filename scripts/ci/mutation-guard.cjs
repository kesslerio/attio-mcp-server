#!/usr/bin/env node
/**
 * Incremental StrykerJS mutation-score ratchet guard (#1447).
 *
 * Modes:
 *  - `--update-baseline`: reads `reports/mutation/mutation.json` from a full
 *    `bun run test:mutation` run and writes `.github/mutation-baseline.json`
 *    with per-file and per-directory mutation scores.
 *  - `--changed` (default in CI): detects changed files under the covered
 *    request-building core directories against `MUTATION_BASE_REF` (default
 *    `origin/main` or `HEAD~1`), runs StrykerJS incrementally on ONLY those
 *    changed files, and fails if any changed file's mutation score drops below
 *    its recorded baseline in `.github/mutation-baseline.json`.
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = process.cwd();
const REPORT_PATH = path.join(ROOT, 'reports', 'mutation', 'mutation.json');
const BASELINE_PATH = path.join(ROOT, '.github', 'mutation-baseline.json');
const UPDATE_BASELINE = process.argv.includes('--update-baseline');

const COVERED_PREFIXES = [
  'src/utils/filters/',
  'src/utils/attribute-mapping/',
  'src/services/value-transformer/',
  'src/validators/',
];
const COVERED_EXACT = new Set(['src/utils/AttioFieldMapper.ts']);

function isCoveredFile(relPath) {
  if (!relPath.endsWith('.ts')) return false;
  if (relPath.endsWith('/types.ts') || relPath.endsWith('/index.ts')) {
    return relPath === 'src/services/value-transformer/index.ts' || relPath === 'src/validators/company/index.ts';
  }
  if (COVERED_EXACT.has(relPath)) return true;
  return COVERED_PREFIXES.some((prefix) => relPath.startsWith(prefix));
}

function scoreMutants(mutants) {
  let killed = 0;
  let timeout = 0;
  let survived = 0;
  let noCoverage = 0;

  for (const m of mutants || []) {
    if (m.status === 'Killed') killed++;
    else if (m.status === 'Timeout') timeout++;
    else if (m.status === 'Survived') survived++;
    else if (m.status === 'NoCoverage') noCoverage++;
  }

  const detected = killed + timeout;
  const totalValid = detected + survived + noCoverage;
  const totalCovered = detected + survived;

  return {
    score: totalValid > 0 ? Number(((detected / totalValid) * 100).toFixed(2)) : 100,
    coveredScore:
      totalCovered > 0 ? Number(((detected / totalCovered) * 100).toFixed(2)) : 100,
    killed,
    timeout,
    survived,
    noCoverage,
    totalValid,
  };
}

function summarizeReport(report) {
  const files = {};
  const dirBuckets = new Map();

  for (const [filePath, fileData] of Object.entries(report.files || {})) {
    const normalized = filePath.split(path.sep).join('/');
    const stats = scoreMutants(fileData.mutants);
    files[normalized] = stats;

    const dirKey =
      COVERED_PREFIXES.find((p) => normalized.startsWith(p))?.replace(/\/$/, '') ||
      normalized;
    if (!dirBuckets.has(dirKey)) dirBuckets.set(dirKey, []);
    dirBuckets.get(dirKey).push(...(fileData.mutants || []));
  }

  const directories = {};
  for (const [dir, mutants] of [...dirBuckets.entries()].sort()) {
    directories[dir] = scoreMutants(mutants);
  }

  return { directories, files };
}

if (UPDATE_BASELINE) {
  if (!fs.existsSync(REPORT_PATH)) {
    console.error(`❌ Missing ${path.relative(ROOT, REPORT_PATH)}. Run bun run test:mutation first.`);
    process.exit(1);
  }
  const report = JSON.parse(fs.readFileSync(REPORT_PATH, 'utf8'));
  const summary = summarizeReport(report);
  fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(summary, null, 2)}\n`);
  console.log(`✅ Updated ${path.relative(ROOT, BASELINE_PATH)} (${Object.keys(summary.files).length} files)`);
  for (const [dir, s] of Object.entries(summary.directories)) {
    console.log(`  ${dir}: ${s.score}% (covered: ${s.coveredScore}%, killed: ${s.killed + s.timeout}/${s.totalValid})`);
  }
  process.exit(0);
}

if (!fs.existsSync(BASELINE_PATH)) {
  console.error(`❌ Missing ${path.relative(ROOT, BASELINE_PATH)}.`);
  process.exit(1);
}

const baseRef = process.env.MUTATION_BASE_REF || 'origin/main';
const diffRes = spawnSync('git', ['diff', '--name-only', `${baseRef}...HEAD`], {
  cwd: ROOT,
  encoding: 'utf8',
});
const fallbackDiff =
  diffRes.status === 0
    ? diffRes.stdout
    : spawnSync('git', ['diff', '--name-only', 'HEAD~1', 'HEAD'], {
        cwd: ROOT,
        encoding: 'utf8',
      }).stdout;

const changedCovered = (fallbackDiff || '')
  .trim()
  .split('\n')
  .filter(Boolean)
  .filter((f) => isCoveredFile(f) && fs.existsSync(path.join(ROOT, f)));

if (changedCovered.length === 0) {
  console.log('✅ No covered request-building core files changed — skipping incremental mutation run.');
  process.exit(0);
}

console.log(`🧬 Running incremental StrykerJS on ${changedCovered.length} changed file(s):`);
for (const f of changedCovered) console.log(`  - ${f}`);

const strykerRes = spawnSync(
  'bunx',
  [
    'stryker',
    'run',
    'configs/stryker/stryker.config.json',
    '--mutate',
    changedCovered.join(','),
  ],
  { cwd: ROOT, stdio: 'inherit' }
);

if (strykerRes.status !== 0) {
  process.exit(strykerRes.status || 1);
}

const report = JSON.parse(fs.readFileSync(REPORT_PATH, 'utf8'));
const current = summarizeReport(report);
const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));

const regressions = [];
for (const file of changedCovered) {
  const cur = current.files[file];
  if (!cur) continue;
  const prev = baseline.files?.[file];
  const minScore = prev ? prev.score : 60;
  if (cur.score < minScore) {
    regressions.push(
      `${file}: mutation score dropped to ${cur.score}% (minimum allowed: ${minScore}%)`
    );
  } else {
    console.log(`  ✅ ${file}: ${cur.score}% >= baseline ${minScore}%`);
  }
}

if (regressions.length > 0) {
  console.error('\n❌ Mutation score regression detected:');
  for (const r of regressions) console.error(`  - ${r}`);
  process.exit(1);
}

console.log('✅ Incremental mutation ratchet passed.');
