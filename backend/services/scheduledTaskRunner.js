const { Client } = require('pg');
const logger = require('../config/logger');
const { tasks } = require('./scheduledTasks');

const jobIds = { booking: 1, hourly: 2, maintenance: 3 };

function parseSchedule(group, scheduleTime, jobName, prefix) {
  if (!Object.hasOwn(jobIds, group) || !prefix || typeof jobName !== 'string') return null;
  const expectedName = `${prefix}-${group}`;
  const resourceName = /^projects\/[^/]+\/locations\/[^/]+\/jobs\/([^/]+)$/.exec(jobName);
  if (jobName !== expectedName && resourceName?.[1] !== expectedName) return null;
  if (typeof scheduleTime !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00(?:\.0+)?(?:Z|[+-]\d{2}:\d{2})$/.test(scheduleTime)) return null;
  const localTime = scheduleTime.slice(0, 16);
  const calendar = new Date(`${localTime}:00Z`);
  if (Number.isNaN(calendar.getTime()) || calendar.toISOString().slice(0, 16) !== localTime) return null;
  const window = new Date(scheduleTime);
  if (Number.isNaN(window.getTime()) || window.getTime() > Date.now() + 60000) return null;
  const hour = window.getUTCHours();
  const minute = window.getUTCMinutes();
  if (group === 'booking' && minute % 5 === 0) return window;
  if (group === 'hourly' && minute === 5) return window;
  if (group === 'maintenance' && (hour === 2 || hour === 3) && minute % 15 === 0) return window;
  return null;
}

async function runScheduledGroup(group, window, {
  connect = () => new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000,
    statement_timeout: 5000, query_timeout: 7000 }),
  taskList = tasks,
  abort = () => process.exit(1),
} = {}) {
  const due = taskList.filter(task => task.group === group && task.due(window));
  if (!due.length) return { failed: [], completed: [], skipped: [] };
  const deadline = Date.now() + 225000;
  const client = connect();
  let locked = false;
  let lockLost = false;
  client.on('error', (error) => {
    lockLost = true;
    logger.error('Scheduled task database connection lost', { group, error: error.message });
    // Stop task execution if the DB releases this instance's advisory lock.
    if (locked) abort();
  });
  try {
    await client.connect();
    const { rows } = await client.query('SELECT pg_try_advisory_lock(913024, $1) AS acquired', [jobIds[group]]);
    locked = rows[0].acquired;
    if (!locked) return { busy: true };
    const result = { failed: [], completed: [], skipped: [] };
    for (const task of due) {
      if (lockLost) throw new Error('Scheduled task lock lost');
      const values = [task.name, window.toISOString()];
      // UTC timestamp without timezone matches the app's Prisma timestamp columns.
      const existing = await client.query('SELECT 1 FROM public.scheduled_task_runs WHERE task = $1 AND scheduled_for = $2::timestamptz AT TIME ZONE \'UTC\'', values);
      if (existing.rowCount) {
        result.skipped.push(task.name);
        continue;
      }
      try {
        if (Date.now() >= deadline) throw new Error('Scheduled group deadline reached');
        const outcome = await task.run(window, deadline);
        if (lockLost) throw new Error('Scheduled task lock lost');
        await client.query(`INSERT INTO public.scheduled_task_runs (task, scheduled_for, status)
          VALUES ($1, $2::timestamptz AT TIME ZONE 'UTC', $3)`, [...values, outcome?.skipped ? 'skipped' : 'completed']);
        logger.info('Scheduled task finished', { group, task: task.name, window, ...outcome });
        result[outcome?.skipped ? 'skipped' : 'completed'].push(task.name);
      } catch (error) {
        result.failed.push(task.name);
        logger.error('Scheduled task failed', { group, task: task.name, window, error: error.message });
      }
    }
    return result;
  } finally {
    locked = false;
    // A session advisory lock is released when its connection closes.
    await client.end();
  }
}

module.exports = { jobIds, parseSchedule, runScheduledGroup };
