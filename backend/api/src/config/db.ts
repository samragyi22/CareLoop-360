import dns from 'dns';
import mongoose from 'mongoose';
import { env } from './env';
import { logger } from '../utils/logger';

function ensureWindowsSrvDnsFallback(): void {
  if (
    process.platform === 'win32' &&
    !env.isProduction &&
    env.MONGODB_URI.startsWith('mongodb+srv://')
  ) {
    const currentServers = dns.getServers();
    const onlyLoopback =
      currentServers.length > 0 &&
      currentServers.every((s) => s === '127.0.0.1' || s === '::1');
    if (onlyLoopback) {
      dns.setServers(['8.8.8.8', '1.1.1.1']);
      logger.warn('Node.js DNS defaulted to loopback on Windows; using public DNS for local Atlas SRV lookup');
    }
  }
}

const READY_STATE_LABELS: Record<number, string> = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

export async function connectDatabase(): Promise<void> {
  ensureWindowsSrvDnsFallback();
  mongoose.set('strictQuery', true);

  mongoose.connection.on('error', (err) => {
    logger.error('MongoDB connection error', { message: err.message });
  });

  mongoose.connection.on('disconnected', () => {
    logger.warn('MongoDB disconnected');
  });

  await mongoose.connect(env.MONGODB_URI, {
    serverSelectionTimeoutMS: 10000,
  });

  logger.info('MongoDB connected', { state: getDatabaseStatus().state });
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

export function getDatabaseStatus(): { connected: boolean; state: string } {
  const readyState = mongoose.connection.readyState;
  return {
    connected: readyState === 1,
    state: READY_STATE_LABELS[readyState] ?? 'unknown',
  };
}
