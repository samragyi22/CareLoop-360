// The calling agent's telephone. Rings the patient's real phone, through Twilio, to deliver messages
// the clinic has waiting. It is the only way those messages reach the patient. CareLoop dials only
// numbers on CALL_ALLOWED_NUMBERS.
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
// However much is waiting, CareLoop does not ring the same phone again by itself sooner than this.
// A person pressing "ring now" is not held back by it.
const PATIENT_REST_MS = 10 * 60_000;
const RING_SECONDS = 30;
// How long a placed call counts as ringing if Twilio never reports back.
const RINGING_MS = (RING_SECONDS + 15) * 1000;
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
    throw Object.assign(
      new Error(`Twilio refused the call (${response.status}${json.code ? `, code ${json.code}` : ''}): ${json.message ?? 'no reason given'}`),
      { twilioCode: json.code }
    );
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

// What happened when a phone was asked to ring, so whoever pressed the button can be told.
export type PhoneRingState =
  | 'RINGING'
  | 'ALREADY_RINGING'
  | 'ON_A_CALL'
  | 'NOT_SET_UP'
  | 'NO_NUMBER'
  | 'NUMBER_NOT_ALLOWED'
  | 'CALLS_SWITCHED_OFF'
  | 'OUTSIDE_HOURS'
  | 'RESTING'
  | 'NOTHING_WAITING'
  | 'REFUSED';

export interface PhoneRing {
  state: PhoneRingState;
  twilioCode?: number;
}

interface RingOptions {
  // Someone pressed a button to ring now: the rest period and the limit on tries do not apply.
  requested?: boolean;
  // The message they asked for. It is read out first.
  firstOutreachId?: string;
  // The patient asked to be rung themselves, so any hour is fine.
  byPatient?: boolean;
}

const dialing = new Set<string>();
const ringing = new Map<string, { callSid: string; until: number }>();

function isRinging(patientId: string, now: Date): boolean {
  const entry = ringing.get(patientId);
  if (!entry) return false;
  if (entry.until > now.getTime()) return true;
  ringing.delete(patientId);
  return false;
}

async function ringPatient(patientId: string, now: Date, options: RingOptions = {}): Promise<PhoneRing> {
  if (!env.phone.ready) return { state: 'NOT_SET_UP' };
  if (isOnACall(patientId)) return { state: 'ON_A_CALL' };
  if (dialing.has(patientId) || isRinging(patientId, now)) return { state: 'ALREADY_RINGING' };
  dialing.add(patientId);
  try {
    const patient = await Patient.findById(patientId).populate('userId', 'name phone status').lean();
    const user = patient?.userId as unknown as { _id: unknown; name: string; phone: string | null; status: string } | null;
    if (!patient || !user || user.status !== 'ACTIVE') return { state: 'CALLS_SWITCHED_OFF' };

    const to = normalizePhone(user.phone);
    if (!to) return { state: 'NO_NUMBER' };
    // The allow-list is the safety catch: demo patients carry made-up numbers that may be real.
    if (!env.phone.allowedNumbers.includes(to)) return { state: 'NUMBER_NOT_ALLOWED' };
    if (!options.byPatient) {
      if (patient.communicationPreferences?.voiceCalls === false) return { state: 'CALLS_SWITCHED_OFF' };
      if (!withinCallingHours(patient.timezone, patient.communicationPreferences?.preferredCallWindow)) {
        return { state: 'OUTSIDE_HOURS' };
      }
    }
    if (!options.requested) {
      const rungRecently = await Outreach.exists({
        patientId,
        lastPhoneAttemptAt: { $gt: new Date(now.getTime() - PATIENT_REST_MS) },
      });
      if (rungRecently) return { state: 'RESTING' };
    }

    // Only the messages this call will actually read are counted as tried.
    const waitingFilter = options.requested ? { status: 'DUE' } : ringableFilter(now);
    const first = options.firstOutreachId
      ? await Outreach.findOne({ _id: options.firstOutreachId, patientId, status: 'DUE' }).select('_id').lean()
      : null;
    if (options.firstOutreachId && !first) return { state: 'NOTHING_WAITING' };
    const others = await Outreach.find({ patientId, ...waitingFilter, ...(first ? { _id: { $ne: first._id } } : {}) })
      .sort({ scheduledFor: 1 })
      .limit(MESSAGES_PER_CALL - (first ? 1 : 0))
      .select('_id')
      .lean();
    const ids = [...(first ? [first] : []), ...others].map((w) => w._id);
    if (ids.length === 0) return { state: 'NOTHING_WAITING' };

    // Claim them first. If two triggers race, only one finds anything left to claim.
    const claimed = await Outreach.updateMany(
      { _id: { $in: ids }, ...waitingFilter },
      { $inc: { phoneAttempts: 1 }, $set: { lastPhoneAttemptAt: now } }
    );
    if (claimed.modifiedCount === 0) return { state: 'NOTHING_WAITING' };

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
      ringing.set(patientId, { callSid: call.sid, until: Date.now() + RINGING_MS });
      await Outreach.updateMany({ _id: { $in: ids } }, { $set: { lastCallSid: call.sid } });
      await recordAuditLog({
        action: 'OUTREACH_PHONE_DIALED',
        resourceType: 'OUTREACH',
        resourceId: ids[0].toString(),
        metadata: {
          patientId,
          messagesWaiting: ids.length,
          callSid: call.sid,
          askedFor: options.byPatient ? 'patient' : options.requested ? 'clinic' : 'schedule',
        },
      });
      logger.info('Phone call placed', { patientId, messagesWaiting: ids.length, callSid: call.sid });
      return { state: 'RINGING' };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'unknown';
      logger.warn('Phone call could not be placed', { patientId, message });
      await Outreach.updateMany(
        { _id: { $in: ids } },
        { $push: { attempts: { at: now, outcome: 'FAILED', voiceSessionId: null } } }
      );
      return { state: 'REFUSED', twilioCode: (err as { twilioCode?: number }).twilioCode };
    }
  } finally {
    dialing.delete(patientId);
  }
}

// The clinic pressed a button to deliver this message now.
export function ringForMessage(patientId: string, outreachId: string): Promise<PhoneRing> {
  return ringPatient(patientId, new Date(), { requested: true, firstOutreachId: outreachId });
}

// The patient asked CareLoop to ring their own phone and read what the clinic has waiting.
export function ringOwnPhone(patientId: string): Promise<PhoneRing> {
  return ringPatient(patientId, new Date(), { requested: true, byPatient: true });
}

// Rings every patient who has something waiting and may be phoned. Safe to call often: left to
// itself, CareLoop rings each message at most twice, at least fifteen minutes apart.
export async function placeDueCalls(): Promise<number> {
  if (!env.phone.ready) return 0;
  const now = new Date();
  try {
    const patientIds = (await Outreach.distinct('patientId', ringableFilter(now))).map(String);
    let placed = 0;
    for (const patientId of patientIds.slice(0, 20)) {
      if ((await ringPatient(patientId, now)).state === 'RINGING') placed += 1;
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
  for (const [patientId, entry] of ringing) {
    if (entry.callSid === callSid) ringing.delete(patientId);
  }
  const outcome = UNANSWERED[callStatus];
  if (!outcome) return;
  const result = await Outreach.updateMany(
    { lastCallSid: callSid, status: 'DUE' },
    { $push: { attempts: { at: new Date(), outcome, voiceSessionId: null } } }
  );
  logger.info('Phone call was not answered', { callSid, callStatus, messages: result.modifiedCount });
}
