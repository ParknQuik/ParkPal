#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '../..');
const CANONICAL_TARGETS = new Set(['docs/product.md', 'docs/development.md', 'docs/operations.md', 'docs/knowledge.md']);

function parseArgs(argv) {
  const options = { section: '', title: '', summary: '', lessons: [], files: [], verification: [], pr: '', replace: false };
  const lists = { '--lesson': 'lessons', '--file': 'files', '--verification': 'verification' };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--replace') { options.replace = true; continue; }
    const value = argv[++i];
    if (!value || /[\r\n]/.test(value)) throw new Error(`Provide a single-line value for ${flag}.`);
    if (lists[flag]) options[lists[flag]].push(value.trim());
    else if (['--section', '--title', '--summary', '--pr'].includes(flag)) options[flag.slice(2)] = value.trim();
    else throw new Error(`Unknown argument: ${flag}`);
  }
  if (!options.section || !options.title || (!options.summary && !options.lessons.length)) {
    throw new Error('Usage: knowledge:add-learning -- --section "docs/development.md#Heading" --title "Subject" --lesson "Approved guidance" [--replace]');
  }
  if (/^#|<!--|-->/.test(options.title)) throw new Error('Title must be plain text.');
  return options;
}

function applyLearning(options, root = ROOT) {
  const [file, heading, ...extra] = options.section.split('#');
  if (!CANONICAL_TARGETS.has(file) || !heading || extra.length) throw new Error('Choose an existing stable canonical file#Heading.');
  const target = path.join(root, file);
  const lines = fs.readFileSync(target, 'utf8').trimEnd().split(/\r?\n/);
  const matches = lines.flatMap((line, i) => line === `## ${heading}` ? [i] : []);
  if (matches.length !== 1) throw new Error('Section heading must exist and be unique.');
  const start = matches[0];
  let end = lines.findIndex((line, i) => i > start && /^#{1,2} /.test(line));
  if (end < 0) end = lines.length;
  const subheading = `### ${options.title}`;
  const previous = lines.findIndex((line, i) => i > start && i < end && line === subheading);
  if (previous >= 0 && !options.replace) throw new Error('Guidance already exists; review it and use --replace after approval.');
  const block = [subheading, '', ...(options.summary ? [options.summary, ''] : []), ...options.lessons.map(x => `- ${x}`)];
  if (options.files.length) block.push('', `Evidence: ${options.files.map(x => `\`${x}\``).join(', ')}.`);
  if (options.verification.length) block.push('', `Validation: ${options.verification.map(x => `\`${x}\``).join('; ')}.`);
  if (options.pr) block.push('', `Review: ${options.pr}.`);
  block.push('');
  if (previous >= 0) {
    let stop = lines.findIndex((line, i) => i > previous && i < end && /^### /.test(line));
    if (stop < 0) stop = end;
    lines.splice(previous, stop - previous, ...block);
  } else lines.splice(end, 0, '', ...block);
  fs.writeFileSync(target, lines.join('\n').trimEnd() + '\n');
  return file;
}

if (require.main === module) {
  try {
    const file = applyLearning(parseArgs(process.argv.slice(2)));
    console.log(`Updated approved guidance in ${file}; refresh mirrors and index.`);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { parseArgs, applyLearning };
