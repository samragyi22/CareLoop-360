import type { Request, Response } from 'express';
import { getDatabaseStatus } from '../config/db';

export function getHealth(_req: Request, res: Response): void {
  const db = getDatabaseStatus();
  const statusCode = db.connected ? 200 : 503;

  res.status(statusCode).json({
    success: db.connected,
    status: db.connected ? 'ok' : 'degraded',
    service: 'careloop-api',
    timestamp: new Date().toISOString(),
    database: {
      connected: db.connected,
      state: db.state,
    },
  });
}
