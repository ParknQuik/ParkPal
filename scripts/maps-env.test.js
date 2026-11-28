const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const web = 'VITE_GOOGLE_MAPS_API_KEY';
const android = 'GOOGLE_MAPS_API_KEY_ANDROID';
const ios = 'GOOGLE_MAPS_API_KEY_IOS';
const places = 'GOOGLE_PLACES_API_KEY';
const names = [web, android, ios, places];
const keys = Object.fromEntries(names.map((name, index) => [name, 'AIza' + String(index).repeat(35)]));
const secrets = Object.fromEntries([
  'maps-web-api-key',
  'mobile-google-maps-api-key-android',
  'mobile-google-maps-api-key-ios',
  'google-places-api-key-local',
].map((secret, index) => [secret, keys[names[index]]]));
const files = ['frontend/web/.env.local', 'frontend/mobile/.env.local', 'backend/.env'];
const existing = [
  '# Web configuration\r\nOTHER="multiline\r\n' + web + '=fake\r\nvalue"\r\nexport ' + web + ' = OLD # keep\r\n',
  'EXPO_PUBLIC_API_URL=http://localhost:3001/api/v1\n' + android + '=OLD\n',
  'DATABASE_URL=postgres://fixture\n# unchanged',
];

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maps-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const directory of ['bin', 'tmp', 'scripts', 'frontend/web', 'frontend/mobile', 'backend']) {
    fs.mkdirSync(path.join(root, directory), { recursive: true });
  }
  fs.copyFileSync(path.join(__dirname, 'maps-env.js'), path.join(root, 'scripts/maps-env.js'));
  fs.writeFileSync(path.join(root, '.gitignore'), '.env\n.env.local\n.maps-sync-*/\n');
  assert.equal(spawnSync('git', ['init', '-q'], { cwd: root }).status, 0);
  files.forEach((file, index) => fs.writeFileSync(path.join(root, file), existing[index], { mode: 0o644 }));
  const read = file => fs.readFileSync(path.join(root, file), 'utf8');

  const mock = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const command = path.basename(process.argv[1]);
const config = JSON.parse(process.env.FIXTURE_CONFIG);
const log = entry => fs.appendFileSync(process.env.FIXTURE_LOG, JSON.stringify(entry) + '\\n');
log([command, ...args]);
if (command === 'gcloud') {
  const secret = args[args.indexOf('--secret') + 1];
  if (secret === config.failedSecret) {
    console.error(config.secrets[secret]);
    process.exit(1);
  }
  console.log(config.secrets[secret] ?? '');
} else {
  if (process.env.EAS_PROJECT_ID !== '9d33320e-1433-4dbb-a8a9-247ab2a84f6f') process.exit(5);
  const [operation, environment] = args;
  const scope = args[args.indexOf('--scope') + 1];
  const state = process.env.FIXTURE_REMOTE;
  if (operation === 'env:push') {
    const file = args[args.indexOf('--path') + 1];
    if ((fs.statSync(file).mode & 0o777) !== 0o600 || (fs.statSync(path.dirname(file)).mode & 0o777) !== 0o700) process.exit(2);
    const assignments = require('node:util').parseEnv(fs.readFileSync(file, 'utf8'));
    if (Object.keys(assignments).join(',') !== config.mobileNames.join(',')) process.exit(3);
    const remote = JSON.parse(fs.readFileSync(state, 'utf8'));
    Object.assign(remote[environment], assignments);
    if (config.failVerify) delete remote[environment][config.mobileNames[1]];
    fs.writeFileSync(state, JSON.stringify(remote));
    if (config.failPush) {
      console.error(assignments[config.mobileNames[0]]);
      process.exit(4);
    }
  } else {
    const remote = JSON.parse(fs.readFileSync(state, 'utf8'));
    console.log('Environment: ' + environment);
    if (scope === 'account') process.exit(0);
    for (const [name, value] of Object.entries(remote[environment])) {
      console.log('ID          fixture-id');
      console.log('Name        ' + name);
      console.log('Value       ' + value);
      console.log('Scope       PROJECT');
      console.log('Environments  ' + (name === config.sharedName ? environment + ', PRODUCTION' : environment.toUpperCase()));
    }
  }
}
`;
  for (const command of ['gcloud', 'eas']) {
    fs.writeFileSync(path.join(root, 'bin', command), mock, { mode: 0o755 });
  }

  const remote = {
    development: { EXPO_PUBLIC_API_URL: 'dev-url', [android]: 'old Android', [ios]: 'old iOS' },
    preview: { EXPO_PUBLIC_API_URL: 'preview-url', [android]: 'old Android', [ios]: 'old iOS' },
    production: { EXPO_PUBLIC_API_URL: 'prod-url', [android]: 'old Android', [ios]: 'old iOS' },
  };
  fs.writeFileSync(path.join(root, 'remote.json'), JSON.stringify(remote));
  fs.writeFileSync(path.join(root, 'calls'), '');
  function run(args, overrides = {}) {
    const result = spawnSync(process.execPath, ['scripts/maps-env.js', ...args], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: path.join(root, 'bin') + path.delimiter + process.env.PATH,
        TMPDIR: path.join(root, 'tmp'),
        EAS_PROJECT_ID: 'unrelated-project',
        FIXTURE_CONFIG: JSON.stringify({ secrets, mobileNames: [android, ios], ...overrides }),
        FIXTURE_REMOTE: path.join(root, 'remote.json'),
        FIXTURE_LOG: path.join(root, 'calls'),
      },
    });
    const output = result.stdout + result.stderr;
    for (const value of Object.values(keys)) assert.equal(output.includes(value), false, 'Maps key leaked to command output');
    assert.deepEqual(fs.readdirSync(path.join(root, 'tmp')), []);
    return { status: result.status, output };
  }

  return {
    root, read, run, remote,
    calls: () => read('calls').trim().split('\n').filter(Boolean).map(JSON.parse),
    remoteState: () => JSON.parse(read('remote.json')),
  };
}

const local = ['sync', '--target', 'local'];
const eas = ['sync', '--target', 'eas', '--environment', 'preview'];

test('check identifies missing and malformed local platform keys', t => {
  const f = fixture(t);
  const result = f.run(['check']);
  assert.equal(result.status, 1);
  assert.match(result.output, /Web .* malformed/);
  assert.match(result.output, /iOS .* missing/);
  assert.match(result.output, /Local backend .* missing/);
});

test('dry runs report only names and destinations without accessing services', t => {
  const f = fixture(t);
  assert.match(f.run(local).output, /frontend\/web\/\.env\.local.*VITE_GOOGLE_MAPS_API_KEY/);
  assert.match(f.run(eas).output, /EAS .*\(preview\).*GOOGLE_MAPS_API_KEY_ANDROID.*GOOGLE_MAPS_API_KEY_IOS/);
  assert.equal(f.run(['sync', '--target', 'eas', '--environment', 'wrong', '--apply']).status, 1);
  assert.deepEqual(f.calls(), []);
  assert.deepEqual(files.map(f.read), existing);
});

test('local sync preserves unrelated settings and applies owner-only permissions', t => {
  const f = fixture(t);
  assert.equal(f.run([...local, '--apply']).status, 0);
  assert.equal(f.read(files[0]), existing[0].replace('OLD', keys[web]));
  assert.equal(f.read(files[1]), existing[1].replace('OLD', keys[android]) + ios + '=' + keys[ios] + '\n');
  assert.equal(f.read(files[2]), existing[2] + '\n' + places + '=' + keys[places] + '\n');
  for (const file of files) assert.equal(fs.statSync(path.join(f.root, file)).mode & 0o777, 0o600);
  assert.equal(f.run(['check']).status, 0);

  fs.appendFileSync(path.join(f.root, files[1]), android + '=' + keys[web] + '\n');
  assert.match(f.run(['check']).output, /Android .* reused by Web/);
});

test('local sync leaves every file unchanged on missing, malformed, duplicate, or inaccessible credentials', t => {
  const f = fixture(t);
  const lastSecret = 'google-places-api-key-local';
  for (const [value, problem] of [['', 'missing'], ['invalid', 'malformed'], [keys[web], 'reused']]) {
    const result = f.run([...local, '--apply'], { secrets: { ...secrets, [lastSecret]: value } });
    assert.equal(result.status, 1);
    assert.match(result.output, new RegExp(problem));
    assert.deepEqual(files.map(f.read), existing);
  }
  const failed = f.run([...local, '--apply'], { failedSecret: lastSecret });
  assert.equal(failed.status, 1);
  assert.match(failed.output, /Could not read Secret Manager entry/);
  assert.deepEqual(files.map(f.read), existing);
});

test('check applies mobile env fallback and accepts dotenv colon assignments', t => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.root, files[0]), `${web}: ${keys[web]}\n`);
  fs.writeFileSync(path.join(f.root, files[1]), `${android}=${keys[android]}\n`);
  fs.writeFileSync(path.join(f.root, 'frontend/mobile/.env'), `${android}=OLD\n${ios}=${keys[ios]}\n`);
  fs.writeFileSync(path.join(f.root, files[2]), `${places}=${keys[places]}\n`);
  assert.equal(f.run(['check']).status, 0);
});

test('local sync restores an earlier file when a later file changes after staging', t => {
  const f = fixture(t);
  const git = path.join(f.root, 'bin/git');
  fs.writeFileSync(git, `#!/usr/bin/env node
const fs = require('node:fs');
if (process.argv.at(-1) === 'backend/.env') fs.appendFileSync('${files[1]}', '# concurrent edit\\n');
`, { mode: 0o755 });
  const result = f.run([...local, '--apply']);
  assert.equal(result.status, 1);
  assert.match(result.output, /frontend\/mobile\/\.env\.local changed during sync/);
  assert.deepEqual(files.map(f.read), [existing[0], existing[1] + '# concurrent edit\n', existing[2]]);
});

test('EAS sync uploads only both Maps variables to the selected environment and verifies them', t => {
  const f = fixture(t);
  assert.equal(f.run([...eas, '--android-version', '2', '--ios-version', '3', '--apply']).status, 0);
  assert.deepEqual(f.remoteState(), {
    ...f.remote,
    preview: { ...f.remote.preview, [android]: keys[android], [ios]: keys[ios] },
  });
  assert.deepEqual(f.calls().filter(call => call[0] === 'gcloud').map(call => call[call.indexOf('--secret') + 1]),
    ['mobile-google-maps-api-key-android', 'mobile-google-maps-api-key-ios']);
  assert.deepEqual(f.calls().filter(call => call[0] === 'gcloud').map(call => call[call.indexOf('access') + 1]), ['2', '3']);
  assert.ok(f.calls().some(call => call.includes('--include-sensitive')));
  assert.deepEqual(files.map(f.read), existing);
});

test('EAS rejects shared variables before uploading', t => {
  const f = fixture(t);
  const result = f.run([...eas, '--apply'], { sharedName: android });
  assert.equal(result.status, 1);
  assert.match(result.output, /must be scoped to this project and only preview/);
  assert.deepEqual(f.remoteState(), f.remote);
  assert.equal(f.calls().some(call => call.includes('env:push')), false);
});

test('EAS cleans up protected files and redacts values on upload and verification failures', t => {
  const f = fixture(t);
  assert.match(f.run([...eas, '--apply'], { failPush: true }).output, /EAS upload failed/);
  assert.match(f.run([...eas, '--apply'], { failVerify: true }).output, /EAS verification failed/);
});
