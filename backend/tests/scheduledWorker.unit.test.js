const { EventEmitter } = require('events');
const { parseSchedule, runScheduledGroup } = require('../services/scheduledTaskRunner');
const { tasks } = require('../services/scheduledTasks');
const { createWorker } = require('../worker');

const prefix = 'parkpal-seed';
const name = (group) => `projects/example/locations/asia-southeast1/jobs/${prefix}-${group}`;
const due = (group, time) => tasks.filter(task => task.group === group && task.due(new Date(time))).map(task => task.name);

test('preserves booking, hourly and UTC maintenance windows', () => {
  expect(due('booking', '2024-01-01T00:05:00Z')).toEqual(['booking-expiry', 'open-time-expiry', 'walk-in-overdue', 'extension-refunds']);
  expect(due('booking', '2024-01-01T00:10:00Z')).toContain('expiry-reminders');
  expect(due('booking', '2024-01-01T00:30:00Z')).toContain('auto-checkout');
  expect(due('hourly', '2024-01-01T00:05:00Z')).toEqual(['crowd-aggregation']);
  expect(due('maintenance', '2024-01-01T02:15:00Z')).toEqual(['performance-retention']);
  expect(due('maintenance', '2024-01-02T02:30:00Z')).toEqual(['candidate-coordinate-retention']);
  expect(due('maintenance', '2024-01-01T03:00:00Z')).toEqual(['regional-refresh']);
  expect(due('maintenance', '2024-01-02T03:00:00Z')).toEqual([]);
});

test('accepts only schedule times and job names for the requested group', () => {
  expect(parseSchedule('hourly', '2024-01-01T00:05:00.000000000Z', name('hourly'), prefix)).toEqual(new Date('2024-01-01T00:05Z'));
  expect(parseSchedule('booking', '2024-01-01T00:05:00+00:00', name('booking'), prefix)).toEqual(new Date('2024-01-01T00:05Z'));
  expect(parseSchedule('booking', '2023-12-31T17:05:00-07:00', `${prefix}-booking`, prefix)).toEqual(new Date('2024-01-01T00:05Z'));
  expect(parseSchedule('hourly', '2024-01-01T00:05:00Z', name('booking'), prefix)).toBeNull();
  expect(parseSchedule('hourly', '2024-01-01T00:10:00Z', name('hourly'), prefix)).toBeNull();
  expect(parseSchedule('maintenance', '2024-02-30T02:15:00Z', name('maintenance'), prefix)).toBeNull();
});

function fakeDatabase() {
  const activeLocks = new Set();
  const completed = new Set();
  return () => {
    let lock;
    const client = new EventEmitter();
    client.connect = async () => {};
    client.end = async () => activeLocks.delete(lock);
    client.query = async (sql, args) => {
      if (sql.includes('pg_try_advisory_lock')) {
        if (activeLocks.has(args[0])) return { rows: [{ acquired: false }] };
        lock = args[0];
        activeLocks.add(lock);
        return { rows: [{ acquired: true }] };
      }
      const key = args.slice(0, 2).join(' ');
      if (sql.startsWith('INSERT')) completed.add(key);
      return { rowCount: Number(completed.has(key)) };
    };
    return client;
  };
}

function task(name, run) {
  return { name, group: 'booking', due: () => true, run };
}

test('only retries unfinished tasks and ignores duplicate deliveries', async () => {
  const first = jest.fn();
  const second = jest.fn().mockRejectedValueOnce(new Error('temporarily unavailable'));
  const services = { connect: fakeDatabase(), taskList: [task('first', first), task('second', second)] };
  const window = new Date('2024-01-01T00:05Z');
  const run = () => runScheduledGroup('booking', window, services);
  await expect(run()).resolves.toEqual({ completed: ['first'], failed: ['second'], skipped: [] });
  await expect(run()).resolves.toEqual({ completed: ['second'], failed: [], skipped: ['first'] });
  await expect(run()).resolves.toEqual({ completed: [], failed: [], skipped: ['first', 'second'] });
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).toHaveBeenCalledTimes(2);
  expect(second).toHaveBeenCalledWith(window, expect.any(Number));
});

test('locks due tasks across concurrent deliveries for different windows', async () => {
  let complete;
  let markStarted;
  const started = new Promise((resolve) => { markStarted = resolve; });
  const run = jest.fn(() => {
    markStarted();
    return new Promise((resolve) => { complete = resolve; });
  });
  const services = { connect: fakeDatabase(), taskList: [task('one', run)] };
  const first = runScheduledGroup('booking', new Date('2024-01-01T00:05Z'), services);
  await started;
  await expect(runScheduledGroup('booking', new Date('2024-01-01T00:10Z'), services)).resolves.toEqual({ busy: true });
  complete();
  await expect(first).resolves.toMatchObject({ completed: ['one'] });
  expect(run).toHaveBeenCalledTimes(1);
});

test('worker rejects malformed delivery and reports retryable job failures', async () => {
  const run = jest.fn().mockResolvedValue({ failed: ['booking-expiry'] });
  const original = process.env.WORKER_SCHEDULER_JOB_PREFIX;
  process.env.WORKER_SCHEDULER_JOB_PREFIX = prefix;
  try {
    const worker = createWorker({ run });
    const route = worker._router.stack.find(layer => layer.route?.path === '/jobs/booking').route.stack[0].handle;
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    await route({ get: () => undefined }, res);
    expect(res.status).toHaveBeenLastCalledWith(400);
    expect(run).not.toHaveBeenCalled();
    const headers = { 'X-CloudScheduler-ScheduleTime': '2024-01-01T00:05:00Z', 'X-CloudScheduler-JobName': name('booking') };
    await route({ get: key => headers[key] }, res);
    expect(res.status).toHaveBeenLastCalledWith(503);
    expect(run).toHaveBeenCalledWith('booking', new Date('2024-01-01T00:05Z'));
  } finally {
    if (original === undefined) delete process.env.WORKER_SCHEDULER_JOB_PREFIX;
    else process.env.WORKER_SCHEDULER_JOB_PREFIX = original;
  }
});
