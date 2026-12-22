import type { Types } from 'mongoose';
import { AppError } from '../middleware/errorHandler';
import {
  ACTIVE_APPOINTMENT_STATUSES,
  Appointment,
  type AppointmentStatus,
} from '../models/Appointment';
import { Availability } from '../models/Availability';

export interface PaginationParams {
  page: number;
  limit: number;
  skip: number;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export function parsePagination(query: Record<string, unknown>, maxLimit = 50): PaginationParams {
  const rawPage = Number(query.page ?? 1);
  const rawLimit = Number(query.limit ?? 20);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.min(Math.floor(rawLimit), maxLimit)
      : 20;
  return { page, limit, skip: (page - 1) * limit };
}

export function buildPaginationMeta(total: number, params: PaginationParams): PaginationMeta {
  return {
    page: params.page,
    limit: params.limit,
    total,
    totalPages: Math.max(1, Math.ceil(total / params.limit)),
  };
}

export function isValidTimeZone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function rangesOverlap(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number
): boolean {
  return aStart < bEnd && bStart < aEnd;
}

function getTzParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);

  const map: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = Number(part.value);
    }
  }
  const hour = map.hour === 24 ? 0 : map.hour;
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour,
    minute: map.minute,
    second: map.second,
  };
}

export function zonedDateTimeToUtc(dateStr: string, timeStr: string, timeZone: string): Date {
  const [year, month, day] = dateStr.split('-').map(Number);
  const [hour, minute] = timeStr.split(':').map(Number);
  const utcGuess = new Date(Date.UTC(year, month - 1, day, hour, minute, 0, 0));

  const zoned = getTzParts(utcGuess, timeZone);
  const zonedAsUtcMs = Date.UTC(
    zoned.year,
    zoned.month - 1,
    zoned.day,
    zoned.hour,
    zoned.minute,
    zoned.second,
    0
  );
  const offsetMs = zonedAsUtcMs - utcGuess.getTime();
  return new Date(utcGuess.getTime() - offsetMs);
}

export function getZonedDateAndMinutes(date: Date, timeZone: string): {
  dateStr: string;
  dayOfWeek: number;
  minutes: number;
} {
  const parts = getTzParts(date, timeZone);
  const dateStr = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(
    parts.day
  ).padStart(2, '0')}`;
  const dayOfWeek = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
  return {
    dateStr,
    dayOfWeek,
    minutes: parts.hour * 60 + parts.minute,
  };
}

export async function assertNoAvailabilityOverlap(params: {
  doctorId: string | Types.ObjectId;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  excludeId?: string;
}): Promise<void> {
  const filter: Record<string, unknown> = {
    doctorId: params.doctorId,
    dayOfWeek: params.dayOfWeek,
    active: true,
  };
  if (params.excludeId) {
    filter._id = { $ne: params.excludeId };
  }

  const existing = await Availability.find(filter).select('startTime endTime').lean();
  const nextStart = timeToMinutes(params.startTime);
  const nextEnd = timeToMinutes(params.endTime);

  for (const window of existing) {
    if (
      rangesOverlap(
        nextStart,
        nextEnd,
        timeToMinutes(window.startTime),
        timeToMinutes(window.endTime)
      )
    ) {
      throw new AppError(
        409,
        `Schedule overlaps with existing window ${window.startTime}–${window.endTime}`,
        'SCHEDULE_CONFLICT'
      );
    }
  }
}

export async function assertSlotAvailableForDoctor(params: {
  doctorId: string | Types.ObjectId;
  clinicId: string | Types.ObjectId;
  startDate: Date;
  endDate: Date;
  excludeAppointmentId?: string;
}): Promise<void> {
  if (params.startDate.getTime() <= Date.now()) {
    throw new AppError(400, 'Appointment time must be in the future', 'PAST_APPOINTMENT');
  }

  const windows = await Availability.find({
    doctorId: params.doctorId,
    clinicId: params.clinicId,
    active: true,
  }).lean();

  if (windows.length === 0) {
    throw new AppError(
      400,
      'This doctor does not have any active availability schedules configured',
      'NO_AVAILABILITY'
    );
  }

  let fitsWindow = false;
  for (const win of windows) {
    const startZoned = getZonedDateAndMinutes(params.startDate, win.timezone);
    const endZoned = getZonedDateAndMinutes(params.endDate, win.timezone);
    if (startZoned.dayOfWeek !== win.dayOfWeek || endZoned.dateStr !== startZoned.dateStr) {
      continue;
    }
    const winStart = timeToMinutes(win.startTime);
    const winEnd = timeToMinutes(win.endTime);
    if (startZoned.minutes >= winStart && endZoned.minutes <= winEnd) {
      fitsWindow = true;
      break;
    }
  }

  if (!fitsWindow) {
    throw new AppError(
      400,
      'Selected time is outside the doctor’s configured availability hours',
      'OUTSIDE_AVAILABILITY'
    );
  }

  const conflictFilter: Record<string, unknown> = {
    doctorId: params.doctorId,
    status: { $in: ACTIVE_APPOINTMENT_STATUSES },
    appointmentDate: { $lt: params.endDate },
    endDate: { $gt: params.startDate },
  };
  if (params.excludeAppointmentId) {
    conflictFilter._id = { $ne: params.excludeAppointmentId };
  }

  const conflict = await Appointment.findOne(conflictFilter).select('_id').lean();
  if (conflict) {
    throw new AppError(
      409,
      'The selected time slot is already booked for this doctor',
      'SLOT_CONFLICT'
    );
  }
}

export async function getAvailableSlotsForDate(params: {
  clinicId: string;
  doctorId: string;
  dateStr: string;
  durationMinutes: number;
}): Promise<Array<{ start: string; end: string; timezone: string; displayTime: string }>> {
  const windows = await Availability.find({
    clinicId: params.clinicId,
    doctorId: params.doctorId,
    active: true,
  }).lean();

  if (windows.length === 0) return [];

  const matchingSlots: Array<{ start: string; end: string; timezone: string; displayTime: string }> =
    [];
  const [y, m, d] = params.dateStr.split('-').map(Number);
  const requestedDayOfWeek = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const dayWindows = windows.filter((w) => w.dayOfWeek === requestedDayOfWeek);
  if (dayWindows.length === 0) return [];

  let minStartMs = Number.POSITIVE_INFINITY;
  let maxEndMs = 0;

  const candidates: Array<{ start: Date; end: Date; timezone: string; displayTime: string }> = [];
  const nowMs = Date.now();

  for (const win of dayWindows) {
    const startMin = timeToMinutes(win.startTime);
    const endMin = timeToMinutes(win.endTime);
    const step = win.slotDurationMinutes;

    for (let cursor = startMin; cursor + params.durationMinutes <= endMin; cursor += step) {
      const hh = String(Math.floor(cursor / 60)).padStart(2, '0');
      const mm = String(cursor % 60).padStart(2, '0');
      const slotStart = zonedDateTimeToUtc(params.dateStr, `${hh}:${mm}`, win.timezone);
      const slotEnd = new Date(slotStart.getTime() + params.durationMinutes * 60_000);
      if (slotStart.getTime() <= nowMs) continue;

      minStartMs = Math.min(minStartMs, slotStart.getTime());
      maxEndMs = Math.max(maxEndMs, slotEnd.getTime());
      candidates.push({
        start: slotStart,
        end: slotEnd,
        timezone: win.timezone,
        displayTime: `${hh}:${mm}`,
      });
    }
  }

  if (candidates.length === 0) return [];

  const existing = await Appointment.find({
    doctorId: params.doctorId,
    status: { $in: ACTIVE_APPOINTMENT_STATUSES },
    appointmentDate: { $lt: new Date(maxEndMs) },
    endDate: { $gt: new Date(minStartMs) },
  })
    .select('appointmentDate endDate')
    .lean();

  for (const slot of candidates) {
    const s = slot.start.getTime();
    const e = slot.end.getTime();
    const overlaps = existing.some(
      (appt) => rangesOverlap(s, e, appt.appointmentDate.getTime(), appt.endDate.getTime())
    );
    if (!overlaps) {
      matchingSlots.push({
        start: slot.start.toISOString(),
        end: slot.end.toISOString(),
        timezone: slot.timezone,
        displayTime: slot.displayTime,
      });
    }
  }

  matchingSlots.sort((a, b) => a.start.localeCompare(b.start));
  return matchingSlots;
}

const CLINIC_ALLOWED_TRANSITIONS: Record<AppointmentStatus, AppointmentStatus[]> = {
  REQUESTED: ['PENDING', 'CONFIRMED', 'REJECTED', 'CANCELLED'],
  PENDING: ['CONFIRMED', 'REJECTED', 'CANCELLED'],
  CONFIRMED: ['COMPLETED', 'NO_SHOW', 'CANCELLED'],
  RESCHEDULED: ['PENDING', 'CONFIRMED', 'COMPLETED', 'NO_SHOW', 'CANCELLED'],
  CANCELLED: [],
  REJECTED: [],
  COMPLETED: [],
  NO_SHOW: [],
};

export function assertValidClinicTransition(
  current: AppointmentStatus,
  next: AppointmentStatus
): void {
  if (!CLINIC_ALLOWED_TRANSITIONS[current]?.includes(next)) {
    throw new AppError(
      400,
      `Cannot transition appointment from ${current} to ${next}`,
      'INVALID_STATE_TRANSITION'
    );
  }
}

export function assertPatientCanModify(current: AppointmentStatus): void {
  if (!ACTIVE_APPOINTMENT_STATUSES.includes(current)) {
    throw new AppError(
      400,
      `Cannot modify an appointment in ${current} status`,
      'INVALID_STATE_TRANSITION'
    );
  }
}
