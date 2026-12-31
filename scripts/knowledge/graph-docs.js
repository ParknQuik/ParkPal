#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// Graphify may be installed into uv/pipx; use its interpreter, not arbitrary system Python.
function main() {
  const located = spawnSync('which', ['graphify'], { encoding: 'utf8' });
  if (located.status !== 0) throw new Error('Install Graphify before running graph:docs.');
  const executable = fs.realpathSync(located.stdout.trim());
  const shebang = fs.readFileSync(executable, 'utf8').split('\n')[0].replace(/^#!/, '').trim();
  const python = process.env.GRAPHIFY_PYTHON || (shebang.startsWith('/') && !/\s/.test(shebang) ? shebang : 'python3');
  const result = spawnSync(python, [path.join(__dirname, 'graph-docs.py'), ...process.argv.slice(2)], { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
