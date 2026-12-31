#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const { SECTION_ROUTES, compactContentBySourcePath } = require('./build-compact-mirrors');
const ROOT = path.resolve(__dirname, '../..');
const slug = title => title.toLowerCase().replace(/[^\w\s-]/g, '').replace(/ /g, '-');

function check() {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, '.agents/knowledge/sources.json'), 'utf8')).sources;
  const canonical = manifest.filter(s => s.path.endsWith('.md')).map(s => s.path);
  if (canonical.length !== 7 || new Set(canonical).size !== 7) throw new Error('Expected seven canonical documents.');
  if (manifest.some(s => /skills\/|archive\//.test(s.path))) throw new Error('Manuals/archives must not be ordinary sources.');
  const compact = compactContentBySourcePath();
  for (const source of manifest) {
    if (!compact[source.path] && !fs.existsSync(path.join(ROOT, source.path))) throw new Error(`Missing source: ${source.path}`);
  }
  const manuals = fs.readdirSync(path.join(ROOT, '.agents/skills')).flatMap(name => {
    const file = `.agents/skills/${name}/SKILL.md`;
    return fs.existsSync(path.join(ROOT, file)) ? [file] : [];
  });
  const refs = manuals.flatMap(file => {
    const dir = path.dirname(path.join(ROOT, file));
    const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.md') ? [path.relative(ROOT, path.join(dir, e.name))] : []);
    return walk(dir);
  });
  const files = [...new Set([...canonical, ...refs])];
  for (const file of files) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    for (const match of text.matchAll(/(?<!!)\[[^\]]*\]\(([^)]+)\)/g)) {
      const target = match[1];
      if (/^[a-z]+:/i.test(target)) continue;
      const [relative, anchor] = target.split('#');
      const resolved = path.resolve(ROOT, path.dirname(file), relative || path.basename(file));
      if (!resolved.startsWith(ROOT + path.sep) || !fs.existsSync(resolved)) throw new Error(`${file}: missing link ${target}`);
      if (anchor) {
        const headings = fs.readFileSync(resolved, 'utf8').split(/\r?\n/).filter(l => /^#{1,6} /.test(l)).map(l => slug(l.replace(/^#+ /, '')));
        if (!headings.includes(anchor)) throw new Error(`${file}: missing heading ${target}`);
      }
    }
  }
  for (const route of SECTION_ROUTES) {
    if (!canonical.includes(route.source)) throw new Error(`Noncanonical route: ${route.source}`);
    if (!fs.readFileSync(path.join(ROOT, route.source), 'utf8').split(/\r?\n/).includes(`## ${route.heading}`)) throw new Error(`Missing route heading: ${route.source}#${route.heading}`);
  }
  const map = JSON.parse(fs.readFileSync(path.join(ROOT, '.agents/knowledge/source-map.json'), 'utf8'));
  for (const entry of map.entries) for (const file of entry.sourcePaths) {
    if (!fs.existsSync(path.join(ROOT, file))) throw new Error(`Missing source-map path: ${file}`);
  }
  console.log(`Verified ${canonical.length} canonical pages, ${SECTION_ROUTES.length} section routes, ${manuals.length} skills, links and source manifests.`);
}
try { check(); } catch (error) { console.error(error.message); process.exitCode = 1; }
