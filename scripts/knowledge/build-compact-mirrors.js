#!/usr/bin/env node

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const COMPACT_DIR = path.join(ROOT, '.agents/knowledge/compact');
const OVERRIDES_DIR = path.join(COMPACT_DIR, 'overrides');

const SECTION_ROUTES = JSON.parse(fs.readFileSync(path.join(ROOT, '.agents/knowledge/routes.json'), 'utf8')).sections;

function sectionRecords(source, subsystem) {
  const lines = fs.readFileSync(path.join(ROOT, source), 'utf8').trimEnd().split(/\r?\n/);
  const headings = lines.flatMap((line, i) => /^## /.test(line) ? [i] : []);
  return headings.map((i, index) => {
    const heading = lines[i].slice(3);
    const end = headings[index + 1] ?? lines.length;
    const route = SECTION_ROUTES.find(item => item.source === source && item.heading === heading);
    if (!route?.purpose) throw new Error(`Missing curated route: ${source}#${heading}`);
    const skills = route.skills || [];
    for (const skill of skills) {
      if (!fs.existsSync(path.join(ROOT, '.agents/skills', skill, 'SKILL.md'))) {
        throw new Error(`Missing routed skill: ${skill}`);
      }
    }
    return {
      id: subsystem + '.' + heading.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      h: heading, sys: subsystem, st: 'current', pri: 'high',
      txt: route.purpose, tags: route.tags || [], skills,
      refs: [source, ...skills.map(skill => `.agents/skills/${skill}/SKILL.md`)],
      src: { path: source, start: i + 1, end }
    };
  });
}

function readOverrideRecords(name) {
  const filePath = path.join(OVERRIDES_DIR, `${name}.jsonl`);
  if (!fs.existsSync(filePath)) return [];

  return fs.readFileSync(filePath, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      try {
        return JSON.parse(line);
      } catch (error) {
        throw new Error(`${path.relative(ROOT, filePath)}:${index + 1}: ${error.message}`);
      }
    });
}

function writeJsonl(name, records) {
  const outputPath = path.join(COMPACT_DIR, `${name}.jsonl`);
  const content = serializeRecords(records);
  fs.mkdirSync(COMPACT_DIR, { recursive: true });
  if (fs.existsSync(outputPath) && fs.readFileSync(outputPath, 'utf8') === content) {
    return { name, count: records.length, path: outputPath, changed: false };
  }
  fs.writeFileSync(outputPath, content);
  return { name, count: records.length, path: outputPath, changed: true };
}

function serializeRecords(records) {
  return `${records.map((item) => JSON.stringify(item)).join('\n')}\n`;
}

function compactRecordSets() {
  const sources = {
    overview: 'README.md',
    workflow: 'AGENTS.md',
    development: 'docs/development.md',
    operations: 'docs/operations.md',
    product: 'docs/product.md',
    status: 'docs/current-state.md',
    knowledge: 'docs/knowledge.md'
  };
  return Object.fromEntries(Object.entries(sources).map(([name, source]) => [
    name, [...sectionRecords(source, name), ...readOverrideRecords(name)]
  ]));
}

function compactSourcePath(name) {
  return `.agents/knowledge/compact/${name}.jsonl`;
}

function compactContentBySourcePath() {
  return Object.fromEntries(
    Object.entries(compactRecordSets()).map(([name, records]) => [
      compactSourcePath(name),
      serializeRecords(records)
    ])
  );
}

function checkJsonl(name, records) {
  const outputPath = path.join(COMPACT_DIR, `${name}.jsonl`);
  const expected = serializeRecords(records);
  const actual = fs.existsSync(outputPath) ? fs.readFileSync(outputPath, 'utf8') : null;

  if (actual === expected) {
    return { name, count: records.length, path: outputPath, stale: false };
  }

  return { name, count: records.length, path: outputPath, stale: true };
}

function main() {
  const checkOnly = process.argv.includes('--check');
  const recordSets = compactRecordSets();
  const outputs = Object.entries(recordSets).map(([name, records]) => (
    checkOnly ? checkJsonl(name, records) : writeJsonl(name, records)
  ));

  for (const output of outputs) {
    const action = checkOnly
      ? (output.stale ? 'Stale' : 'Verified')
      : (output.changed ? 'Wrote' : 'Verified');
    console.log(`${action} ${output.count} compact ${output.name} records at ${path.relative(ROOT, output.path)}.`);
  }

  if (checkOnly && outputs.some((output) => output.stale)) {
    console.error('Tracked compact mirrors are stale. Run `npm run knowledge:compact` and inspect the diff.');
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  SECTION_ROUTES,
  compactContentBySourcePath,
  compactRecordSets,
  compactSourcePath,
  serializeRecords
};
