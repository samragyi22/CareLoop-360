import crypto from 'crypto';
import type { Types } from 'mongoose';
import { AppError } from '../middleware/errorHandler';
import { SlotLock } from '../models/SlotLock';

const BUCKET_SIZE_MS = 5 * 60_000; // Matches Service.durationMinutes minimum (5 min)

export function computeSlotBuckets(startDate: Date, endDate: Date): number[] {
  const startMs = startDate.getTime();
  const endMs = endDate.getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    throw new AppError(400, 'Invalid appointment time range', 'INVALID_DATE');
  }
  const firstBucket = Math.floor(startMs / BUCKET_SIZE_MS) * BUCKET_SIZE_MS;
  const lastBucket = Math.floor((endMs - 1) / BUCKET_SIZE_MS) * BUCKET_SIZE_MS;
  const buckets: number[] = [];
  for (let b = firstBucket; b <= lastBucket; b += BUCKET_SIZE_MS) {
    buckets.push(b);
  }
  return buckets;
}

export async function acquireSlotLocks(
  doctorId: string | Types.ObjectId,
  startDate: Date,
  endDate: Date
): Promise<{ reservationId: string; buckets: number[] }> {
  const reservationId = crypto.randomUUID();
  const buckets = computeSlotBuckets(startDate, endDate);
  const docs = buckets.map((bucketStartMs) => ({
    doctorId,
    bucketStartMs,
    reservationId,
    appointmentId: null,
  }));

  try {
    await SlotLock.insertMany(docs, { ordered: true });
    return { reservationId, buckets };
  } catch (err) {
    // Roll back ONLY the buckets written by this attempt (never touch another booking's locks).
    await SlotLock.deleteMany({ reservationId }).catch(() => {});
    const mongoErr = err as { code?: number; writeErrors?: Array<{ code?: number }> };
    const isDuplicate =
      mongoErr?.code === 11000 ||
      mongoErr?.writeErrors?.some((we) => we.code === 11000);
    if (isDuplicate) {
      throw new AppError(
        409,
        'The selected time slot overlaps with another booking for this doctor',
        'SLOT_CONFLICT'
      );
    }
    throw err;
  }
}

export async function attachAppointmentToLocks(
  reservationId: string,
  appointmentId: string | Types.ObjectId
): Promise<void> {
  await SlotLock.updateMany({ reservationId }, { $set: { appointmentId } });
}

export async function releaseReservationLocks(reservationId: string): Promise<void> {
  await SlotLock.deleteMany({ reservationId }).catch(() => {});
}

export async function releaseAppointmentLocks(
  appointmentId: string | Types.ObjectId
): Promise<void> {
  await SlotLock.deleteMany({ appointmentId }).catch(() => {});
}

// Safely reserves new non-overlapping buckets BEFORE updating the appointment so that
// a conflict or save failure NEVER drops the existing appointment's locks.
export async function reserveRescheduleSlotLocks(
  doctorId: string | Types.ObjectId,
  appointmentId: string | Types.ObjectId,
  oldStart: Date,
  oldEnd: Date,
  newStart: Date,
  newEnd: Date
): Promise<{
  commit: () => Promise<void>;
  rollback: () => Promise<void>;
}> {
  const oldBuckets = computeSlotBuckets(oldStart, oldEnd);
  const newBuckets = computeSlotBuckets(newStart, newEnd);
  const oldSet = new Set(oldBuckets);
  const newSet = new Set(newBuckets);

  const bucketsToAdd = newBuckets.filter((b) => !oldSet.has(b));
  const bucketsToRemove = oldBuckets.filter((b) => !newSet.has(b));
  const reservationId = crypto.randomUUID();

  if (bucketsToAdd.length > 0) {
    try {
      await SlotLock.insertMany(
        bucketsToAdd.map((bucketStartMs) => ({
          doctorId,
          bucketStartMs,
          reservationId,
          appointmentId: null,
        })),
        { ordered: true }
      );
    } catch (err) {
      await SlotLock.deleteMany({ reservationId }).catch(() => {});
      const mongoErr = err as { code?: number; writeErrors?: Array<{ code?: number }> };
      const isDuplicate =
        mongoErr?.code === 11000 ||
        mongoErr?.writeErrors?.some((we) => we.code === 11000);
      if (isDuplicate) {
        throw new AppError(
          409,
          'The selected time slot overlaps with another booking for this doctor',
          'SLOT_CONFLICT'
        );
      }
      throw err;
    }
  }

  return {
    commit: async () => {
      if (bucketsToAdd.length > 0) {
        await SlotLock.updateMany({ reservationId }, { $set: { appointmentId } });
      }
      if (bucketsToRemove.length > 0) {
        await SlotLock.deleteMany({
          doctorId,
          appointmentId,
          bucketStartMs: { $in: bucketsToRemove },
        });
      }
    },
    rollback: async () => {
      if (bucketsToAdd.length > 0) {
        await SlotLock.deleteMany({ reservationId }).catch(() => {});
      }
    },
  };
}
