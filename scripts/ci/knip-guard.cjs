#!/usr/bin/env node
/**
 * Dead-code and unused-export ratchet guard powered by knip.
 *
 * Fails CI on:
 *  - ANY unused source file
 *  - ANY unused dependency / devDependency / unlisted dependency
 *  - ANY newly introduced unused export, type, enumMember, or duplicate export
 *    not already recorded in .github/knip-baseline.json.
 *
 * Run with `--update-baseline` to regenerate .github/knip-baseline.json after
 * intentional cleanups (the baseline should only shrink).
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = process.cwd();
const BASELINE_PATH = path.join(ROOT, '.github', 'knip-baseline.json');
const UPDATE_BASELINE = process.argv.includes('--update-baseline');

function runKnipJson() {
  const res = spawnSync(
    'bunx',
    ['knip', '--reporter', 'json', '--no-progress'],
    {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 20 * 1024 * 1024,
    }
  );

  const stdout = (res.stdout || '').trim();
  const jsonStart = stdout.indexOf('{');
  if (jsonStart === -1) {
    console.error('❌ knip did not emit JSON output.');
    if (res.stderr) console.error(res.stderr);
    process.exit(2);
  }

  try {
    return JSON.parse(stdout.slice(jsonStart));
  } catch (err) {
    console.error('❌ Failed to parse knip JSON output:', err.message);
    process.exit(2);
  }
}

function collectCurrent(report) {
  const unusedFiles = [];
  const unusedDependencies = [];
  const unusedDevDependencies = [];
  const unlistedDependencies = [];
  const exportsSet = new Set();
  const typesSet = new Set();
  const enumMembersSet = new Set();
  const duplicatesSet = new Set();

  for (const f of report.files || []) {
    unusedFiles.push(f);
  }

  for (const issue of report.issues || []) {
    const file = issue.file;
    if (Array.isArray(issue.files)) {
      for (const entry of issue.files) {
        unusedFiles.push(typeof entry === 'string' ? entry : entry.name || file);
      }
    }
    for (const dep of issue.dependencies || []) {
      unusedDependencies.push(`${file}:${dep.name}`);
    }
    for (const dep of issue.devDependencies || []) {
      unusedDevDependencies.push(`${file}:${dep.name}`);
    }
    for (const dep of issue.unlisted || []) {
      unlistedDependencies.push(`${file}:${dep.name}`);
    }
    for (const exp of issue.exports || []) {
      exportsSet.add(`${file}:${exp.name}`);
    }
    for (const typ of issue.types || []) {
      typesSet.add(`${file}:${typ.name}`);
    }
    if (issue.enumMembers && typeof issue.enumMembers === 'object') {
      for (const [enumName, members] of Object.entries(issue.enumMembers)) {
        if (Array.isArray(members)) {
          for (const member of members) {
            const memberName =
              typeof member === 'string' ? member : member.name;
            enumMembersSet.add(`${file}:${enumName}.${memberName}`);
          }
        } else if (members && typeof members === 'object') {
          for (const memberName of Object.keys(members)) {
            enumMembersSet.add(`${file}:${enumName}.${memberName}`);
          }
        }
      }
    }
    for (const dup of issue.duplicates || []) {
      const names = Array.isArray(dup)
        ? dup.map((d) => d.name).join('|')
        : dup.name;
      duplicatesSet.add(`${file}:${names}`);
    }
  }

  return {
    unusedFiles: [...new Set(unusedFiles)].sort(),
    unusedDependencies: [...new Set(unusedDependencies)].sort(),
    unusedDevDependencies: [...new Set(unusedDevDependencies)].sort(),
    unlistedDependencies: [...new Set(unlistedDependencies)].sort(),
    exports: [...exportsSet].sort(),
    types: [...typesSet].sort(),
    enumMembers: [...enumMembersSet].sort(),
    duplicates: [...duplicatesSet].sort(),
  };
}

const report = runKnipJson();
const current = collectCurrent(report);

if (UPDATE_BASELINE) {
  const baseline = {
    exports: current.exports,
    types: current.types,
    enumMembers: current.enumMembers,
    duplicates: current.duplicates,
  };
  fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(baseline, null, 2)}\n`);
  console.log(
    `✅ Updated ${path.relative(ROOT, BASELINE_PATH)} (exports: ${baseline.exports.length}, types: ${baseline.types.length}, enumMembers: ${baseline.enumMembers.length}, duplicates: ${baseline.duplicates.length})`
  );
  process.exit(0);
}

if (!fs.existsSync(BASELINE_PATH)) {
  console.error(
    `❌ Missing ${path.relative(ROOT, BASELINE_PATH)}. Run with --update-baseline first.`
  );
  process.exit(1);
}

const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
const failures = [];

if (current.unusedFiles.length > 0) {
  failures.push(
    `Unused files (${current.unusedFiles.length}):\n  - ${current.unusedFiles.join('\n  - ')}`
  );
}
if (current.unusedDependencies.length > 0) {
  failures.push(
    `Unused dependencies (${current.unusedDependencies.length}):\n  - ${current.unusedDependencies.join('\n  - ')}`
  );
}
if (current.unusedDevDependencies.length > 0) {
  failures.push(
    `Unused devDependencies (${current.unusedDevDependencies.length}):\n  - ${current.unusedDevDependencies.join('\n  - ')}`
  );
}
if (current.unlistedDependencies.length > 0) {
  failures.push(
    `Unlisted dependencies (${current.unlistedDependencies.length}):\n  - ${current.unlistedDependencies.join('\n  - ')}`
  );
}

for (const key of ['exports', 'types', 'enumMembers', 'duplicates']) {
  const allowed = new Set(baseline[key] || []);
  const added = current[key].filter((item) => !allowed.has(item));
  if (added.length > 0) {
    failures.push(
      `New unused ${key} (${added.length}):\n  - ${added.join('\n  - ')}`
    );
  }
}

if (failures.length > 0) {
  console.error('❌ Dead-code check (knip) failed:\n');
  console.error(failures.join('\n\n'));
  process.exit(1);
}

console.log(
  `✅ Dead-code guard passed (unused files: 0, unused deps: 0, baseline exports: ${current.exports.length}/${(baseline.exports || []).length}, types: ${current.types.length}/${(baseline.types || []).length})`
);
