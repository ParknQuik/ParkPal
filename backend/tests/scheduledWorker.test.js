const { Client } = require('pg');
const { runScheduledGroup } = require('../services/scheduledTaskRunner');

test('PostgreSQL serializes overlapping work and preserves the completed window across instances', async () => {
  const connect = () => new Client({ connectionString: process.env.DATABASE_URL });
  const database = connect();
  const window = new Date('2024-01-01T00:10:00Z');
  const name = `worker-test-${process.pid}-${Date.now()}`;
  const run = jest.fn();
  const taskList = [{ name, group: 'booking', due: () => true, run }];

  await database.connect();
  try {
    await database.query('SELECT pg_advisory_lock(913024, 1)');
    await expect(runScheduledGroup('booking', window, { connect, taskList })).resolves.toEqual({ busy: true });
    await database.query('SELECT pg_advisory_unlock(913024, 1)');

    await expect(runScheduledGroup('booking', window, { connect, taskList })).resolves.toMatchObject({ completed: [name] });
    await expect(runScheduledGroup('booking', window, { connect, taskList })).resolves.toMatchObject({ skipped: [name] });
    expect(run).toHaveBeenCalledTimes(1);
    const result = await database.query('SELECT status FROM public.scheduled_task_runs WHERE task = $1', [name]);
    expect(result.rows).toEqual([{ status: 'completed' }]);
  } finally {
    await database.query('DELETE FROM public.scheduled_task_runs WHERE task = $1', [name]);
    await database.end();
  }
});
