import { connectDatabase, disconnectDatabase } from './config/db';
import { env } from './config/env';
import { logger } from './utils/logger';

let isShuttingDown = false;
let keepAliveTimer: NodeJS.Timeout | null = null;

async function startWorker(): Promise<void> {
  logger.info('Starting CareLoop background worker', {
    environment: env.NODE_ENV,
  });

  await connectDatabase();

  // Reminders and follow-up scheduling run inside the API (src/jobs/scheduler.ts). This process is
  // kept for work that should not share the API's event loop, such as a telephony call queue.
  // Reminder, follow-up, and Twilio outbound call processing will be added in later phases.
  keepAliveTimer = setInterval(() => {
    // Keep the event loop active for managed worker process monitoring.
  }, 60_000);

  logger.info('CareLoop worker is ready (no job processors registered)');
}

async function shutdown(signal: string): Promise<void> {
  if (isShuttingDown) return;
  isShuttingDown = true;

  logger.info('Worker graceful shutdown initiated', { signal });

  if (keepAliveTimer) {
    clearInterval(keepAliveTimer);
    keepAliveTimer = null;
  }

  const forceExitTimer = setTimeout(() => {
    logger.error('Worker forced shutdown after timeout');
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  try {
    await disconnectDatabase();
    logger.info('Worker MongoDB disconnected cleanly');
    process.exit(0);
  } catch (err) {
    logger.error('Error during worker shutdown', {
      message: err instanceof Error ? err.message : 'Unknown error',
    });
    process.exit(1);
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

process.on('unhandledRejection', (reason) => {
  logger.error('Worker unhandled promise rejection', {
    message: reason instanceof Error ? reason.message : String(reason),
  });
  void shutdown('unhandledRejection');
});

process.on('uncaughtException', (err) => {
  logger.error('Worker uncaught exception', { message: err.message });
  void shutdown('uncaughtException');
});

startWorker().catch((err) => {
  logger.error('Failed to start CareLoop worker', {
    message: err instanceof Error ? err.message : 'Unknown error',
  });
  process.exit(1);
});
