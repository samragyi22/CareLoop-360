import http from 'http';
import { createApp } from './app';
import { connectDatabase, disconnectDatabase } from './config/db';
import { env } from './config/env';
import { startScheduler, stopScheduler } from './jobs/scheduler';
import { logger } from './utils/logger';
import { attachVoiceGateway, closeVoiceGateway } from './voice/voiceGateway';

let server: http.Server | null = null;
let isShuttingDown = false;

async function startServer(): Promise<void> {
  await connectDatabase();

  const app = createApp();
  server = http.createServer(app);
  attachVoiceGateway(server);

  server.listen(env.PORT, () => {
    logger.info('CareLoop API listening', {
      port: env.PORT,
      environment: env.NODE_ENV,
      allowedOrigins: env.allowedOrigins,
    });
    if (env.RUN_SCHEDULER) startScheduler();
  });
}

async function shutdown(signal: string): Promise<void> {
  if (isShuttingDown) return;
  isShuttingDown = true;

  logger.info('Graceful shutdown initiated', { signal });

  const forceExitTimer = setTimeout(() => {
    logger.error('Forced shutdown after timeout');
    process.exit(1);
  }, 10000);
  forceExitTimer.unref();

  try {
    stopScheduler();
    await closeVoiceGateway();
    if (server) {
      await new Promise<void>((resolve, reject) => {
        server!.close((err) => (err ? reject(err) : resolve()));
      });
      logger.info('HTTP server closed');
    }

    await disconnectDatabase();
    logger.info('MongoDB disconnected cleanly');
    process.exit(0);
  } catch (err) {
    logger.error('Error during shutdown', {
      message: err instanceof Error ? err.message : 'Unknown error',
    });
    process.exit(1);
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled promise rejection', {
    message: reason instanceof Error ? reason.message : String(reason),
  });
  void shutdown('unhandledRejection');
});

process.on('uncaughtException', (err) => {
  logger.error('Uncaught exception', { message: err.message });
  void shutdown('uncaughtException');
});

startServer().catch((err) => {
  logger.error('Failed to start CareLoop API', {
    message: err instanceof Error ? err.message : 'Unknown error',
  });
  process.exit(1);
});
