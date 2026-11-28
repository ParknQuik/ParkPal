#!/usr/bin/env node

// Optional backend URL setup. Use the repository's maps:sync command for Maps keys.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const SECRET_NAME = 'mobile-expo-public-api-url';

function fetchBackendUrl() {
  if (process.env.USE_SECRET_MANAGER !== 'true') return;

  const project = process.env.GCP_PROJECT_ID;
  if (!project) {
    console.error('Set GCP_PROJECT_ID to fetch the mobile backend URL.');
    process.exitCode = 1;
    return;
  }

  const url = execFileSync('gcloud', [
    'secrets', 'versions', 'access', 'latest',
    '--secret', SECRET_NAME, '--project', project, '--quiet',
  ], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    env: {
      ...process.env,
      ...(process.env.GOOGLE_APPLICATION_CREDENTIALS
        ? { CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE: process.env.GOOGLE_APPLICATION_CREDENTIALS }
        : {}),
    },
  }).trim();
  if (!/^https?:\/\/[^\s#'"`]+$/.test(url)) {
    throw new Error('The mobile backend URL secret must contain an HTTP(S) URL.');
  }

  const envPath = path.join(__dirname, '..', '.env.local');
  const content = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
  const assignment = `EXPO_PUBLIC_API_URL=${url}`;
  const existing = /^[\t ]*(?:export[\t ]+)?EXPO_PUBLIC_API_URL[\t ]*=[^\r\n]*/gm;
  const environment = process.env.EXPO_PUBLIC_ENV || 'development';
  const updated = existing.test(content)
    ? content.replace(existing, () => assignment)
    : `${content}${content && !content.endsWith('\n') ? '\n' : ''}${assignment}\n`;
  const finalContent = /^[\t ]*(?:export[\t ]+)?EXPO_PUBLIC_ENV[\t ]*=/m.test(updated)
    ? updated
    : `EXPO_PUBLIC_ENV=${environment}\n${updated}`;

  fs.writeFileSync(envPath, finalContent, { mode: 0o600 });
  console.log('Updated EXPO_PUBLIC_API_URL in .env.local.');
}

try {
  fetchBackendUrl();
} catch {
  console.error(`Could not fetch or save the mobile backend URL. Check GCP_PROJECT_ID, credentials, and access to ${SECRET_NAME}.`);
  process.exitCode = 1;
}
