// Keeps the clinic's calls moving without anyone watching: scheduled calls start ringing when
// their time comes, unanswered ones are marked missed so staff can see them, confirmed
// appointments get a reminder call the day before, and patients who can be phoned are rung.
import { Appointment } from '../models/Appointment';
import { Outreach } from '../models/Outreach';
import { recordAuditLog } from '../services/audit.service';
import { hasVoiceConsent } from '../services/care.service';
import { logger } from '../utils/logger';
import { formatDateTime } from '../voice/speakable';
import { placeDueCalls } from '../voice/telephony';

const TICK_MS = 60_000;
const REMINDER_LEAD_MS = 24 * 60 * 60 * 1000;
// A visit only a few hours away gets no reminder call: there is no time left for one to be useful.
const REMINDER_MIN_NOTICE_MS = 3 * 60 * 60 * 1000;

let timer: NodeJS.Timeout | null = null;
let running = false;

async function startDueCalls(now: Date): Promise<number> {
  const result = await Outreach.updateMany(
    { status: 'SCHEDULED', scheduledFor: { $lte: now } },
    { $set: { status: 'DUE' } }
  );
  return result.modifiedCount;
}

async function markMissedCalls(now: Date): Promise<number> {
  const expired = await Outreach.find({ status: 'DUE', expiresAt: { $lte: now } })
    .select('_id clinicId kind')
    .limit(200)
    .lean();
  for (const call of expired) {
    const updated = await Outreach.updateOne({ _id: call._id, status: 'DUE' }, { $set: { status: 'MISSED' } });
    if (updated.modifiedCount > 0) {
      await recordAuditLog({
        action: 'OUTREACH_MISSED',
        resourceType: 'OUTREACH',
        resourceId: call._id.toString(),
        metadata: { clinicId: call.clinicId.toString(), kind: call.kind },
      });
    }
  }
  return expired.length;
}

async function createReminders(now: Date): Promise<number> {
  const upcoming = await Appointment.find({
    status: 'CONFIRMED',
    appointmentDate: {
      $gt: new Date(now.getTime() + REMINDER_MIN_NOTICE_MS),
      $lte: new Date(now.getTime() + REMINDER_LEAD_MS),
    },
  })
    .populate('doctorId', 'name')
    .populate('serviceId', 'name')
    .limit(200)
    .lean();

  let created = 0;
  for (const appt of upcoming) {
    const already = await Outreach.exists({ appointmentId: appt._id, kind: 'APPOINTMENT_REMINDER' });
    if (already) continue;
    // Reminders are opt-in: no consent, no call.
    if (!(await hasVoiceConsent(appt.patientId.toString(), 'APPOINTMENT_REMINDERS'))) continue;
    try {
      await Outreach.create({
        patientId: appt.patientId,
        clinicId: appt.clinicId,
        doctorId: (appt.doctorId as any)?._id ?? appt.doctorId,
        createdByUserId: null,
        kind: 'APPOINTMENT_REMINDER',
        category: 'APPOINTMENT_UPDATE',
        message: `Reminder: ${(appt.serviceId as any)?.name ?? 'appointment'} with ${(appt.doctorId as any)?.name ?? 'your doctor'} on ${formatDateTime(appt.appointmentDate, appt.timezone)}.`,
        scheduledFor: now,
        expiresAt: appt.appointmentDate,
        status: 'DUE',
        appointmentId: appt._id,
      });
      created += 1;
    } catch (err) {
      // Another tick (or another server) created it first: the unique index keeps it to one.
      if ((err as { code?: number }).code !== 11000) throw err;
    }
  }
  return created;
}

export async function runSchedulerTick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const now = new Date();
    const [started, missed, reminders] = [
      await startDueCalls(now),
      await markMissedCalls(now),
      await createReminders(now),
    ];
    const phoned = await placeDueCalls();
    if (started || missed || reminders || phoned) {
      logger.info('Scheduler tick', {
        callsStarted: started,
        callsMissed: missed,
        remindersCreated: reminders,
        phonesRung: phoned,
      });
    }
  } catch (err) {
    logger.error('Scheduler tick failed', { message: err instanceof Error ? err.message : 'unknown' });
  } finally {
    running = false;
  }
}

export function startScheduler(): void {
  if (timer) return;
  void runSchedulerTick();
  timer = setInterval(() => void runSchedulerTick(), TICK_MS);
  timer.unref();
  logger.info('Care scheduler started', { everyMs: TICK_MS });
}

export function stopScheduler(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
