import type { Types } from 'mongoose';
import { AuditLog } from '../models/AuditLog';
import { logger } from '../utils/logger';

export interface AuditEvent {
  actorUserId?: string | Types.ObjectId | null;
  actorRole?: string | null;
  action: string;
  resourceType?: string | null;
  resourceId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
}

export async function recordAuditLog(event: AuditEvent): Promise<void> {
  try {
    await AuditLog.create({
      actorUserId: event.actorUserId ?? null,
      actorRole: event.actorRole ?? null,
      action: event.action,
      resourceType: event.resourceType ?? null,
      resourceId: event.resourceId ?? null,
      ipAddress: event.ipAddress ?? null,
      userAgent: event.userAgent ? event.userAgent.slice(0, 300) : null,
      metadata: event.metadata ?? {},
    });
  } catch (err) {
    logger.error('Failed to persist audit log', {
      action: event.action,
      message: err instanceof Error ? err.message : 'Unknown error',
    });
  }
}
