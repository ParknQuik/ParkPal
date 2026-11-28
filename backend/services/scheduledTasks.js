const prisma = require('../config/prisma');
const logger = require('../config/logger');

function assertSucceeded(result, name) {
  if (result.failed) throw new Error(`${name}: ${result.failed} items failed`);
  return result;
}

const tasks = [
  { name: 'booking-expiry', group: 'booking', cron: '*/5 * * * *', due: () => true,
    run: () => require('./bookingExpiry').checkExpiredBookings() },
  { name: 'open-time-expiry', group: 'booking', cron: '*/5 * * * *', due: () => true,
    run: () => require('./bookingExpiry').checkMissedOpenTimeBookings() },
  { name: 'walk-in-overdue', group: 'booking', cron: '*/5 * * * *', due: () => true,
    run: async () => assertSucceeded(await require('./autoCheckout').flagOverdueWalkInSessions(), 'Walk-in overdue') },
  { name: 'expiry-reminders', group: 'booking', cron: '*/10 * * * *', due: (time) => time.getUTCMinutes() % 10 === 0,
    run: () => require('./bookingExpiry').sendExpiryReminders() },
  { name: 'auto-checkout', group: 'booking', cron: '*/30 * * * *', due: (time) => time.getUTCMinutes() % 30 === 0,
    run: async () => assertSucceeded(await require('./autoCheckout').autoCheckoutExpiredSessions(), 'Auto-checkout') },
  { name: 'extension-refunds', group: 'booking', cron: '*/5 * * * *', due: () => true,
    run: async (_time, deadline) => assertSucceeded(await require('./extensionRefunds').reconcileExtensionRefunds(deadline), 'Extension refunds') },
  { name: 'crowd-aggregation', group: 'hourly', cron: '5 * * * *', due: () => true,
    run: (time) => require('./crowdParkingAggregation').aggregateCompletedCrowdParking(time) },
  { name: 'performance-retention', group: 'maintenance', cron: '15 2 * * *',
    due: (time) => time.getUTCHours() === 2 && time.getUTCMinutes() === 15,
    run: () => require('./webPerformanceMetrics').pruneWebPerformanceMetrics() },
  { name: 'candidate-coordinate-retention', group: 'maintenance', cron: '30 2 * * *',
    due: (time) => time.getUTCHours() === 2 && time.getUTCMinutes() === 30,
    run: () => require('./parkingCandidateScanService').expireOldCandidateCoordinates() },
  { name: 'regional-refresh', group: 'maintenance', cron: '0 3 * * 1',
    due: (time) => time.getUTCDay() === 1 && time.getUTCHours() === 3 && time.getUTCMinutes() === 0,
    run: async () => {
      const directory = process.env.PARKING_EXTRACT_DIRECTORY;
      if (!directory) return { skipped: 'No prepared extracts configured' };
      const results = await require('./regionalParkingRefresh').refreshRegions(prisma, directory);
      for (const result of results) {
        if (result.error) logger.error('Regional parking refresh failed', result);
        else logger.info('Regional parking refresh completed', result);
      }
      if (results.some((result) => result.error)) throw new Error('One or more regional refreshes failed');
      return { regionsProcessed: results.length };
    } },
];

function scheduleInProcess() {
  const cron = require('node-cron');
  for (const task of tasks) {
    cron.schedule(task.cron, async ({ date }) => {
      try {
        const result = await task.run(date);
        logger.info('Scheduled task finished', { task: task.name, ...result });
      } catch (error) {
        logger.error('Scheduled task failed', { task: task.name, error: error.message });
      }
    }, { timezone: 'UTC', noOverlap: true });
  }
}

module.exports = { tasks, scheduleInProcess };
