#!/usr/bin/env node
require('dotenv').config();
const { Client } = require('pg');
const { spawnSync } = require('child_process');
const { matchesCloudSqlTarget } = require('../config/cloudSql');

const legacyKnowledgeMigration = '20260720000000_add_knowledge_retrieval';
const knowledgeTables = ['knowledge_documents', 'knowledge_chunks', 'knowledge_indexing_runs'];

function prisma(args, schema) {
  const result = spawnSync('npx', ['prisma', ...args, '--schema', schema], { stdio: 'inherit', env: process.env });
  if (result.status !== 0) throw new Error(`Prisma ${args.join(' ')} failed for ${schema}`);
}

async function migrateApp() {
  const url = new URL(process.env.DATABASE_URL);
  if ((process.env.CLOUD_SQL_CONNECTION_NAME || process.env.CLOUD_SQL_DATABASE_NAME) && !matchesCloudSqlTarget(url)) {
    throw new Error('DATABASE_URL does not target the selected Cloud SQL instance and database');
  }
  if (url.searchParams.has('schema') && url.searchParams.get('schema') !== 'public') {
    throw new Error('App migrations require the public PostgreSQL schema');
  }
  const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10000 });
  await client.connect();
  try {
    // Serialize preflight and baseline across migration jobs without taking Prisma's own lock.
    const lock = await client.query('SELECT pg_try_advisory_lock(913024, 0) AS acquired');
    if (!lock.rows[0].acquired) throw new Error('Another app migration is already running');
    const found = await client.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ANY($1)`,
      [knowledgeTables]
    );
    if (found.rows.length) {
      throw new Error(`Refusing to baseline ${legacyKnowledgeMigration}: app database contains RAG tables (${found.rows.map(r => r.table_name).join(', ')}). Move/verify those records first.`);
    }
    const applied = await client.query(
      `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = '_prisma_migrations'`
    );
    let legacyApplied = false;
    if (applied.rowCount) {
      const unresolved = await client.query('SELECT migration_name FROM public."_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL');
      if (unresolved.rowCount) {
        throw new Error(`App database has unresolved Prisma migrations (${unresolved.rows.map(r => r.migration_name).join(', ')}). Review them before deploying.`);
      }
      const record = await client.query('SELECT 1 FROM public."_prisma_migrations" WHERE migration_name = $1 AND finished_at IS NOT NULL AND rolled_back_at IS NULL', [legacyKnowledgeMigration]);
      legacyApplied = record.rowCount > 0;
    }
    if (!legacyApplied) prisma(['migrate', 'resolve', '--applied', legacyKnowledgeMigration], 'prisma/schema.prisma');
    prisma(['migrate', 'deploy'], 'prisma/schema.prisma');
  } finally {
    await client.end();
  }
}

(async () => {
  const args = process.argv.slice(2);
  const appOnly = args.length === 1 && args[0] === '--app-only';
  if (args.length && !appOnly) throw new Error('Usage: node scripts/migrate-databases.js [--app-only]');
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required to migrate the app database');
  if (!appOnly && !process.env.KNOWLEDGE_DATABASE_URL) {
    throw new Error('KNOWLEDGE_DATABASE_URL is required to migrate both databases');
  }
  await migrateApp();
  if (!appOnly) prisma(['migrate', 'deploy'], 'prisma/knowledge/schema.prisma');
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
