require('dotenv').config();

const express = require('express');
const logger = require('./config/logger');
const prisma = require('./config/prisma');
const { validateEnvironment } = require('./config/env-validation');
const { jobIds, parseSchedule, runScheduledGroup } = require('./services/scheduledTaskRunner');

function createWorker({ run = runScheduledGroup } = {}) {
  const app = express();
  app.get('/health/live', (_req, res) => res.json({ status: 'alive' }));
  app.get('/health/ready', async (_req, res) => {
    try {
      await prisma.scheduledTaskRun.count({ take: 1 });
      res.json({ status: 'ready' });
    } catch (error) {
      logger.error('Scheduled worker readiness check failed', { error: error.message });
      res.status(503).json({ status: 'degraded' });
    }
  });

  // Cloud Run IAM authenticates the caller before the request reaches the container.
  for (const group of Object.keys(jobIds)) {
    app.post(`/jobs/${group}`, async (req, res) => {
      const window = parseSchedule(group, req.get('X-CloudScheduler-ScheduleTime'),
        req.get('X-CloudScheduler-JobName'), process.env.WORKER_SCHEDULER_JOB_PREFIX);
      if (!window) return res.status(400).json({ error: 'Invalid Scheduler job or scheduled window' });
      try {
        const result = await run(group, window);
        return res.status(result.busy || result.failed.length ? 503 : 200).json(result);
      } catch (error) {
        logger.error('Scheduled group failed', { group, window, error: error.message });
        return res.status(503).json({ error: 'Scheduled group failed' });
      }
    });
  }
  return app;
}

if (require.main === module) {
  validateEnvironment('worker');
  require('./config/secretManager').initialize();
  const server = createWorker().listen(process.env.PORT, '0.0.0.0', () => logger.info('Scheduled worker listening'));
  process.once('SIGTERM', () => server.close(() => prisma.$disconnect()));
}

module.exports = { createWorker };
