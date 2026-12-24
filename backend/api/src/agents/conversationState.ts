import crypto from 'crypto';
import type { ConversationState, PendingConfirmation, ReplyLanguage } from './types';

export const CONFIRMATION_TTL_MS = 3 * 60_000;

export function createInitialConversationState(language: ReplyLanguage = 'en'): ConversationState {
  return {
    activeAgent: null,
    workflowStep: 'IDLE',
    language,
    specialty: null,
    preferredDate: null,

    lastClinics: [],
    lastDoctors: [],
    lastServices: [],
    lastSlots: [],
    offeredTimes: [],
    lastAppointments: [],
    slotPurpose: null,

    selectedClinic: null,
    selectedDoctor: null,
    selectedService: null,
    selectedAppointment: null,

    pendingConfirmation: null,
    confirmationVerifiedForId: null,
  };
}

export function setPendingConfirmation(
  state: ConversationState,
  action: PendingConfirmation['action'],
  summary: string,
  payload: PendingConfirmation['payload']
): PendingConfirmation {
  const now = Date.now();
  const confirmation: PendingConfirmation = {
    id: crypto.randomUUID(),
    action,
    idempotencyKey: crypto.randomUUID(),
    summary,
    payload,
    createdAt: now,
    expiresAt: now + CONFIRMATION_TTL_MS,
  };
  state.pendingConfirmation = confirmation;
  state.confirmationVerifiedForId = null;
  state.workflowStep = 'AWAITING_CONFIRMATION';
  return confirmation;
}

export function clearPendingConfirmation(state: ConversationState): void {
  state.pendingConfirmation = null;
  state.confirmationVerifiedForId = null;
  if (state.workflowStep === 'AWAITING_CONFIRMATION') {
    state.workflowStep = 'IDLE';
  }
}

export function getActivePendingConfirmation(
  state: ConversationState
): PendingConfirmation | null {
  if (!state.pendingConfirmation) return null;
  if (state.pendingConfirmation.expiresAt <= Date.now()) {
    clearPendingConfirmation(state);
    return null;
  }
  return state.pendingConfirmation;
}

function safeZone(timeZone: string): string {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone });
    return timeZone;
  } catch {
    return 'UTC';
  }
}

// YYYY-MM-DD for "now + offsetDays" as the calendar reads in that timezone.
export function localDate(timeZone: string, offsetDays = 0, from = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: safeZone(timeZone),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(from);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const shifted = new Date(Date.UTC(get('year'), get('month') - 1, get('day') + offsetDays));
  return shifted.toISOString().slice(0, 10);
}

export function weekdayOf(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// The model is poor at calendar arithmetic, so it is handed the next week already worked out.
function describeCalendar(timeZone: string): string {
  const today = localDate(timeZone);
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = localDate(timeZone, i + 1);
    return `${WEEKDAYS[weekdayOf(date)].slice(0, 3)}=${date}`;
  });
  return `today=${today} (${WEEKDAYS[weekdayOf(today)]}); next days: ${days.join(', ')}`;
}

// Kept short on purpose: this is sent with every model request and the token budget is small.
export function buildStateSummaryForPrompt(state: ConversationState, timeZone: string): string {
  const parts: string[] = [describeCalendar(timeZone)];
  if (state.selectedDoctor) {
    parts.push(
      `doctor in focus: ${state.selectedDoctor.name} (${state.selectedDoctor.specialty}, ${state.selectedDoctor.clinicName})`
    );
  }
  if (state.selectedService) parts.push(`service in focus: ${state.selectedService.name}`);
  if (state.preferredDate) parts.push(`date in focus: ${state.preferredDate}`);
  if (state.lastSlots.length > 0) {
    parts.push(
      `open slots just offered (${state.lastSlots[0].date}): ${state.lastSlots
        .slice(0, 8)
        .map((s) => s.displayTime)
        .join(', ')}`
    );
  }
  if (state.lastDoctors.length > 1) {
    parts.push(`doctors just listed: ${state.lastDoctors.slice(0, 5).map((d) => d.name).join('; ')}`);
  }
  if (state.lastAppointments.length > 0) {
    parts.push(
      `patient's appointments: ${state.lastAppointments
        .slice(0, 4)
        .map((a) => `${a.serviceName} with ${a.doctorName} on ${a.appointmentDate.slice(0, 10)} [${a.status}]`)
        .join('; ')}`
    );
  }
  return parts.join('\n');
}
