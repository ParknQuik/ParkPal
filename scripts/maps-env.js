#!/usr/bin/env node

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseEnv, parseArgs } = require('node:util');

const root = path.resolve(__dirname, '..');
const project = 'parkpal-474417';
const mobile = 'frontend/mobile';
const easProject = '9d33320e-1433-4dbb-a8a9-247ab2a84f6f';
const credentials = [
  { label: 'Web', name: 'VITE_GOOGLE_MAPS_API_KEY', secret: 'maps-web-api-key' },
  { label: 'Android', name: 'GOOGLE_MAPS_API_KEY_ANDROID', secret: 'mobile-google-maps-api-key-android' },
  { label: 'iOS', name: 'GOOGLE_MAPS_API_KEY_IOS', secret: 'mobile-google-maps-api-key-ios' },
  { label: 'Local backend', name: 'GOOGLE_PLACES_API_KEY', secret: 'google-places-api-key-local' },
];
const mobileKeys = credentials.slice(1, 3);
const environments = ['development', 'preview', 'production'];
const keyFormat = /^AIza[A-Za-z0-9_-]{35}$/;
// Match whole dotenv assignments so text inside a multiline value stays intact.
const envAssignment = /^([ \t]*(?:export[ \t]+)?([\w.-]+))([ \t]*=[ \t]*|:[ \t]+)('(?:\\'|[^'])*'|"(?:\\"|[^"])*"|`(?:\\`|[^`])*`|[^#\r\n]*?)([ \t]*(?:#[^\r\n]*)?)(?=\r?$)/gm;
const tempDirs = new Set();

class MapsError extends Error {}

function run(command, args, failure) {
  const isEas = command === 'eas';
  const result = spawnSync(command, args, {
    cwd: isEas ? path.join(root, mobile) : root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      NO_COLOR: '1',
      FORCE_COLOR: '0',
      ...(isEas ? { EAS_PROJECT_ID: easProject } : {}),
    },
    timeout: 120_000,
  });
  if (result.status !== 0) throw new MapsError(failure);
  return result.stdout;
}

function localGroups() {
  const mobileEnv = fs.existsSync(path.join(root, mobile, '.env')) &&
    !fs.existsSync(path.join(root, mobile, '.env.local')) ? '.env' : '.env.local';
  return [
    { file: 'frontend/web/.env.local', entries: credentials.slice(0, 1) },
    { file: `${mobile}/${mobileEnv}`, entries: mobileKeys },
    { file: 'backend/.env', entries: credentials.slice(3) },
  ];
}

function snapshot(file) {
  const target = path.join(root, file);
  const stat = fs.lstatSync(target, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw new MapsError(`${file} must be a regular file.`);
  return stat ? fs.readFileSync(target, 'utf8') : null;
}

function validate(entries, values) {
  const problems = [];
  for (const { label, name } of entries) {
    const value = values[name];
    if (!value) problems.push(`${label} ${name} is missing.`);
    else if (!keyFormat.test(value)) problems.push(`${label} ${name} is malformed.`);
    else {
      const reused = entries.filter(entry => entry.name !== name && values[entry.name] === value);
      if (reused.length) problems.push(`${label} ${name} is reused by ${reused.map(entry => entry.label).join(', ')}.`);
    }
  }
  if (problems.length) throw new MapsError(problems.join('\n'));
}

function fetchKeys(entries, versions) {
  const values = Object.fromEntries(entries.map(({ name, secret }) => {
    const version = versions[name] ?? 'latest';
    const value = run('gcloud', [
      'secrets', 'versions', 'access', version, '--secret', secret, '--project', project, '--quiet',
    ], `Could not read Secret Manager entry ${secret}:${version} in project ${project}. Check gcloud authentication and secret access.`);
    return [name, value.replace(/\r?\n$/, '')];
  }));
  validate(entries, values);
  return values;
}

function assignments(entries, values) {
  return entries.map(({ name }) => `${name}=${values[name]}\n`).join('');
}

function updateAssignments(content, entries, values) {
  const newline = content.includes('\r\n') ? '\r\n' : '\n';
  const pending = new Set(entries.map(entry => entry.name));
  const updated = content.replace(envAssignment, (line, prefix, name, delimiter, oldValue, suffix) => {
    if (!entries.some(entry => entry.name === name)) return line;
    pending.delete(name);
    return `${prefix}${delimiter}${values[name]}${suffix}`;
  });
  if (!pending.size) return updated;
  const separator = updated && !updated.endsWith('\n') ? newline : '';
  return updated + separator + [...pending].map(name => `${name}=${values[name]}${newline}`).join('');
}

function readEnv(file) {
  const content = snapshot(file) ?? '';
  // dotenv accepts a colon before whitespace as an assignment delimiter.
  return parseEnv(content.replace(envAssignment, (line, prefix, name, delimiter, value, suffix) =>
    delimiter.startsWith(':') ? `${prefix}=${value}${suffix}` : line));
}

function tempDir(parent) {
  const directory = fs.mkdtempSync(path.join(parent, '.maps-sync-'));
  tempDirs.add(directory);
  return directory;
}

function syncLocal(groups, values) {
  const staged = groups.map(({ file, entries }) => {
    run('git', ['check-ignore', '--quiet', '--', file], `${file} must be ignored by Git before syncing.`);
    const target = path.join(root, file);
    const original = snapshot(file);
    const directory = tempDir(path.dirname(target));
    const replacement = path.join(directory, 'replacement');
    const backup = path.join(directory, 'backup');
    const updated = updateAssignments(original ?? '', entries, values);
    fs.writeFileSync(replacement, updated, { mode: 0o600 });
    if (original !== null) fs.writeFileSync(backup, original, { mode: 0o600 });
    return { file, target, original, updated, directory, replacement, backup };
  });

  const applied = [];
  try {
    for (const item of staged) {
      if (snapshot(item.file) !== item.original) throw new MapsError(`${item.file} changed during sync. Retry after saving your edits.`);
      fs.renameSync(item.replacement, item.target);
      applied.push(item);
    }
  } catch (error) {
    const failed = [];
    for (const item of applied.reverse()) {
      try {
        if (snapshot(item.file) !== item.updated) throw new Error('Destination changed after sync.');
        if (item.original === null) fs.unlinkSync(item.target);
        else fs.renameSync(item.backup, item.target);
      } catch {
        if (item.original === null) failed.push(item.file);
        else {
          tempDirs.delete(item.directory);
          failed.push(`${item.file} (protected backup at ${item.backup})`);
        }
      }
    }
    if (failed.length) throw new MapsError(`Local sync could not restore ${failed.join(', ')}. Inspect those files before retrying.`);
    throw error;
  }
}

function listEas(environment, scope, includeSensitive = false) {
  const args = ['env:list', environment, '--format', 'long', '--scope', scope];
  if (includeSensitive) args.push('--include-sensitive');
  const output = run('eas', args, `Could not inspect EAS ${scope} variables in ${environment}. Check eas login and project access.`);
  if (!output.includes(`Environment: ${environment}`)) {
    throw new MapsError('Could not read EAS environment metadata. Check the installed EAS CLI version.');
  }

  return output.split(/^ID[ \t]+/m).slice(1).map(record => ({
    name: record.match(/^Name[ \t]+(\S+)[ \t]*$/m)?.[1],
    value: record.match(/^Value[ \t]+(\S+)[ \t]*$/m)?.[1],
    scope: record.match(/^Scope[ \t]+(\S+)[ \t]*$/m)?.[1]?.toLowerCase(),
    environments: record.match(/^Environments[ \t]+(.+)$/m)?.[1].split(',').map(value => value.trim().toLowerCase()),
  }));
}

function syncEas(environment, values) {
  const existing = [...listEas(environment, 'project'), ...listEas(environment, 'account')];
  for (const { name } of mobileKeys) {
    if (existing.some(variable => variable.name === name &&
      (variable.scope !== 'project' || variable.environments?.join(',') !== environment))) {
      throw new MapsError(`EAS ${name} must be scoped to this project and only ${environment}. Review its existing scope before syncing.`);
    }
  }

  const upload = path.join(tempDir(os.tmpdir()), 'maps.env');
  fs.writeFileSync(upload, assignments(mobileKeys, values), { mode: 0o600 });
  run('eas', ['env:push', environment, '--path', upload, '--force'],
    `EAS upload failed in ${environment}. Check eas login and project access, then rerun sync to verify both values.`);

  const remote = listEas(environment, 'project', true);
  for (const { name } of mobileKeys) {
    const matches = remote.filter(variable => variable.name === name);
    if (matches.length !== 1 || matches[0].value !== values[name] ||
      matches[0].scope !== 'project' || matches[0].environments?.join(',') !== environment) {
      throw new MapsError(`EAS verification failed for ${name} in ${environment}. The upload may already have changed this environment.`);
    }
  }
}

function main([command, ...args]) {
  if (command === 'check' && !args.length) {
    const groups = localGroups();
    const values = Object.fromEntries(groups.flatMap(({ file, entries }) => {
      const env = file === `${mobile}/.env.local`
        ? { ...readEnv(`${mobile}/.env`), ...readEnv(file) }
        : readEnv(file);
      return entries.map(({ name }) => [name, env[name]]);
    }));
    validate(credentials, values);
    console.log('Local Maps keys are present, well formed, and distinct.');
    return;
  }

  const usage = 'Usage: npm run maps:sync -- --target local|eas [--environment development|preview|production] [--android-version N --ios-version N] [--apply]';
  let options;
  try {
    ({ values: options } = parseArgs({ args, options: {
      target: { type: 'string' },
      environment: { type: 'string' },
      'android-version': { type: 'string' },
      'ios-version': { type: 'string' },
      apply: { type: 'boolean' },
    } }));
  } catch {
    throw new MapsError(usage);
  }
  const { target, environment, apply } = options;
  const versions = {
    [mobileKeys[0].name]: options['android-version'],
    [mobileKeys[1].name]: options['ios-version'],
  };
  const pins = Object.values(versions).filter(version => version !== undefined);
  if (command !== 'sync' || (target !== 'local' && target !== 'eas') ||
    (target === 'local' && (environment !== undefined || pins.length)) ||
    (target === 'eas' && !environments.includes(environment)) ||
    (pins.length && (pins.length !== mobileKeys.length || pins.some(pin => !/^[1-9]\d*$/.test(pin))))) {
    throw new MapsError(usage);
  }

  const groups = target === 'local' ? localGroups() : [{ file: `EAS project ${easProject} (${environment})`, entries: mobileKeys }];
  for (const { file, entries } of groups) {
    console.log(`${file}: ${entries.map(entry => entry.name).join(', ')}`);
  }
  if (!apply) {
    console.log('Dry run. Pass --apply to sync.');
    return;
  }

  const values = fetchKeys(target === 'local' ? credentials : mobileKeys, versions);
  if (target === 'local') syncLocal(groups, values);
  else syncEas(environment, values);
  console.log(target === 'local' ? 'Updated local Maps keys.' : `Updated and verified EAS Maps keys in ${environment}.`);
}

function cleanup() {
  for (const directory of tempDirs) {
    try {
      fs.rmSync(directory, { recursive: true, force: true });
    } catch {
      console.error(`Could not remove protected temporary directory ${directory}.`);
      process.exitCode = 1;
    }
  }
}

for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  process.once(signal, () => {
    process.exitCode = code;
    process.exit();
  });
}
process.on('exit', cleanup);

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof MapsError ? error.message : 'Maps command failed. Check env file permissions and retry.');
  process.exitCode = 1;
}
