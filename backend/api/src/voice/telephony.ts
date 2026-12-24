// Rings the patient's real phone for calls the clinic has waiting, through Twilio. The phone call
// is joined to the same CareLoop session a browser call uses, so everything said and done on it is
// identical. CareLoop dials only numbers on CALL_ALLOWED_NUMBERS.
import crypto from 'crypto';
import { env, normalizePhone } from '../config/env';
import { Outreach, type OutreachAttemptOutcome } from '../models/Outreach';
import { Patient } from '../models/Patient';
import { recordAuditLog } from '../services/audit.service';
import { logger } from '../utils/logger';
import { issueVoiceTicket } from './tickets';

export const PHONE_WS_PATH = '/api/v1/voice/phone';
const STATUS_PATH = '/api/v1/voice/phone/status';

const MAX_PHONE_ATTEMPTS = 2;
const RETRY_GAP_MS = 15 * 60_000;
// One call reads out at most this many messages (the same limit the call script uses).
const MESSAGES_PER_CALL = 3;
// However much is waiting, the same phone is not rung again sooner than this.
const PATIENT_REST_MS = 10 * 60_000;
const RING_SECONDS = 30;
// The token must outlive the ringing, the pick-up, and any trial announcement before the stream.
const PHONE_TICKET_TTL_MS = 3 * 60_000;
// Nobody wants the clinic's assistant ringing at night. Used unless the patient set their own hours.
const DEFAULT_CALL_WINDOW = { start: '08:00', end: '21:00' };

type ActiveCheck = (patientId: string) => boolean;
let isOnACall: ActiveCheck = () => false;
// Set by the voice gateway, which knows who is on a call right now.
export function registerActiveCallCheck(check: ActiveCheck): void {
  isOnACall = check;
}

function minutesNowIn(timeZone: string): number {
  const read = (tz: string) =>
    new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(
      new Date()
    );
  let clock: string;
  try {
    clock = read(timeZone);
  } catch {
    clock = read('Asia/Kolkata');
  }
  const [h, m] = clock.split(':').map(Number);
  return (h % 24) * 60 + m;
}

function withinCallingHours(timeZone: string, window?: { start?: string; end?: string }): boolean {
  const toMinutes = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number);
    return h * 60 + m;
  };
  const start = toMinutes(window?.start || DEFAULT_CALL_WINDOW.start);
  const end = toMinutes(window?.end || DEFAULT_CALL_WINDOW.end);
  const now = minutesNowIn(timeZone);
  return start <= end ? now >= start && now < end : now >= start || now < end;
}

async function twilioCreateCall(form: Record<string, string>): Promise<{ sid: string }> {
  const auth = Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString('base64');
  const response = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Calls.json`,
    {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(15_000),
    }
  );
  const json = (await response.json().catch(() => ({}))) as { sid?: string; message?: string; code?: number };
  if (!response.ok || !json.sid) {
    throw new Error(`Twilio refused the call (${response.status}${json.code ? `, code ${json.code}` : ''}): ${json.message ?? 'no reason given'}`);
  }
  return { sid: json.sid };
}

// Calls waiting to be delivered whose phone has not been rung too often or too recently.
function ringableFilter(now: Date): Record<string, unknown> {
  return {
    status: 'DUE',
    $and: [
      { $or: [{ phoneAttempts: { $exists: false } }, { phoneAttempts: { $lt: MAX_PHONE_ATTEMPTS } }] },
      {
        $or: [
          { lastPhoneAttemptAt: null },
          { lastPhoneAttemptAt: { $exists: false } },
          { lastPhoneAttemptAt: { $lte: new Date(now.getTime() - RETRY_GAP_MS) } },
        ],
      },
    ],
  };
}

const dialing = new Set<string>();

async function ringPatient(patientId: string, now: Date): Promise<boolean> {
  if (dialing.has(patientId) || isOnACall(patientId)) return false;
  dialing.add(patientId);
  try {
    const patient = await Patient.findById(patientId).populate('userId', 'name phone status').lean();
    const user = patient?.userId as unknown as { _id: unknown; name: string; phone: string | null; status: string } | null;
    if (!patient || !user || user.status !== 'ACTIVE') return false;

    const to = normalizePhone(user.phone);
    // The allow-list is the safety catch: demo patients carry made-up numbers that may be real.
    if (!to || !env.phone.allowedNumbers.includes(to)) return false;
    if (patient.communicationPreferences?.voiceCalls === false) return false;
    if (!withinCallingHours(patient.timezone, patient.communicationPreferences?.preferredCallWindow)) return false;

    const rungRecently = await Outreach.exists({
      patientId,
      lastPhoneAttemptAt: { $gt: new Date(now.getTime() - PATIENT_REST_MS) },
    });
    if (rungRecently) return false;

    // Only the messages this call will actually read are counted as tried.
    const waiting = await Outreach.find({ patientId, ...ringableFilter(now) })
      .sort({ scheduledFor: 1 })
      .limit(MESSAGES_PER_CALL)
      .select('_id')
      .lean();
    if (waiting.length === 0) return false;
    const ids = waiting.map((w) => w._id);

    // Claim them first. If two triggers race, only one finds anything left to claim.
    const claimed = await Outreach.updateMany(
      { _id: { $in: ids }, ...ringableFilter(now) },
      { $inc: { phoneAttempts: 1 }, $set: { lastPhoneAttemptAt: now } }
    );
    if (claimed.modifiedCount === 0) return false;

    const { ticket } = issueVoiceTicket(
      {
        userId: String(user._id),
        patientId,
        name: user.name,
        preferredLanguage: patient.preferredLanguage,
        timezone: patient.timezone,
        outreachId: ids[0].toString(),
        channel: 'PHONE',
      },
      PHONE_TICKET_TTL_MS
    );
    const streamUrl = `${env.phone.publicBaseUrl.replace(/^http/, 'ws')}${PHONE_WS_PATH}`;
    const twiml =
      `<?xml version="1.0" encoding="UTF-8"?><Response><Connect><Stream url="${streamUrl}">` +
      `<Parameter name="token" value="${ticket}"/></Stream></Connect></Response>`;

    try {
      const call = await twilioCreateCall({
        To: to,
        From: env.phone.from!,
        Twiml: twiml,
        Timeout: String(RING_SECONDS),
        StatusCallback: `${env.phone.publicBaseUrl}${STATUS_PATH}`,
        StatusCallbackMethod: 'POST',
      });
      await Outreach.updateMany({ _id: { $in: ids } }, { $set: { lastCallSid: call.sid } });
      await recordAuditLog({
        action: 'OUTREACH_PHONE_DIALED',
        resourceType: 'OUTREACH',
        resourceId: ids[0].toString(),
        metadata: { patientId, messagesWaiting: ids.length, callSid: call.sid },
      });
      logger.info('Phone call placed', { patientId, messagesWaiting: ids.length, callSid: call.sid });
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'unknown';
      logger.warn('Phone call could not be placed', { patientId, message });
      await Outreach.updateMany(
        { _id: { $in: ids } },
        { $push: { attempts: { at: now, outcome: 'FAILED', voiceSessionId: null } } }
      );
      return false;
    }
  } finally {
    dialing.delete(patientId);
  }
}

// Rings every patient who has something waiting and may be phoned. Safe to call often: each
// message is rung at most twice, at least fifteen minutes apart.
export async function placeDueCalls(onlyPatientId?: string): Promise<number> {
  if (!env.phone.ready) return 0;
  const now = new Date();
  try {
    const filter = { ...ringableFilter(now), ...(onlyPatientId ? { patientId: onlyPatientId } : {}) };
    const patientIds = (await Outreach.distinct('patientId', filter)).map(String);
    let placed = 0;
    for (const patientId of patientIds.slice(0, 20)) {
      if (await ringPatient(patientId, now)) placed += 1;
    }
    return placed;
  } catch (err) {
    logger.warn('Could not check for phone calls to place', {
      message: err instanceof Error ? err.message : 'unknown',
    });
    return 0;
  }
}

// Twilio signs every webhook with the account's auth token, so a forged "call failed" is refused.
export function isFromTwilio(params: Record<string, string>, signature: string | undefined): boolean {
  if (!signature || !env.TWILIO_AUTH_TOKEN) return false;
  const url = `${env.phone.publicBaseUrl}${STATUS_PATH}`;
  const payload = Object.keys(params)
    .sort()
    .reduce((text, key) => text + key + params[key], url);
  const expected = crypto.createHmac('sha1', env.TWILIO_AUTH_TOKEN).update(payload).digest('base64');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const UNANSWERED: Record<string, OutreachAttemptOutcome> = {
  'no-answer': 'NO_ANSWER',
  busy: 'BUSY',
  failed: 'FAILED',
  canceled: 'FAILED',
};

// The end of a phone call as Twilio saw it. An answered call is recorded by the session itself;
// this notes the ones that never connected so the clinic can see the phone was tried.
export async function recordCallEnded(callSid: string, callStatus: string): Promise<void> {
  const outcome = UNANSWERED[callStatus];
  if (!outcome) return;
  const result = await Outreach.updateMany(
    { lastCallSid: callSid, status: 'DUE' },
    { $push: { attempts: { at: new Date(), outcome, voiceSessionId: null } } }
  );
  logger.info('Phone call was not answered', { callSid, callStatus, messages: result.modifiedCount });
}
