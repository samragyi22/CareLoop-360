import crypto from 'crypto';
import type { ConversationState, PendingConfirmation } from './types';

export const CONFIRMATION_TTL_MS = 3 * 60_000;

export function createInitialConversationState(): ConversationState {
  return {
    activeIntent: null,
    activeAgent: null,
    workflowStep: 'IDLE',
    specialty: null,
    locationHint: null,
    preferredDate: null,

    lastClinics: [],
    lastDoctors: [],
    lastServices: [],
    lastSlots: [],
    lastAppointments: [],

    selectedClinic: null,
    selectedDoctor: null,
    selectedService: null,
    selectedSlot: null,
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

export function buildStateSummaryForPrompt(state: ConversationState): string {
  const parts: string[] = [
    `workflowStep=${state.workflowStep}`,
    `activeAgent=${state.activeAgent ?? 'none'}`,
    `todayUTC=${new Date().toISOString().slice(0, 10)}`,
  ];
  if (state.specialty) parts.push(`specialty="${state.specialty}"`);
  if (state.locationHint) parts.push(`locationHint="${state.locationHint}"`);
  if (state.preferredDate) parts.push(`preferredDate=${state.preferredDate}`);
  if (state.selectedClinic) {
    parts.push(`selectedClinic=${state.selectedClinic.id} ("${state.selectedClinic.name}")`);
  }
  if (state.selectedDoctor) {
    parts.push(
      `selectedDoctor=${state.selectedDoctor.id} ("${state.selectedDoctor.name}", ${state.selectedDoctor.specialty})`
    );
  }
  if (state.selectedService) {
    parts.push(
      `selectedService=${state.selectedService.id} ("${state.selectedService.name}", ${state.selectedService.durationMinutes}m)`
    );
  }
  if (state.selectedSlot) {
    parts.push(
      `selectedSlot=${state.selectedSlot.start} (${state.selectedSlot.displayTime} ${state.selectedSlot.timezone})`
    );
  }
  if (state.selectedAppointment) {
    parts.push(
      `selectedAppointment=${state.selectedAppointment.id} (${state.selectedAppointment.serviceName} at ${state.selectedAppointment.clinicName}, ${state.selectedAppointment.appointmentDate}, status=${state.selectedAppointment.status})`
    );
  }
  if (state.lastClinics.length > 0) {
    parts.push(
      `lastClinics=[${state.lastClinics.map((c, i) => `${i + 1}:${c.id} "${c.name}" (${c.city})`).join('; ')}]`
    );
  }
  if (state.lastDoctors.length > 0) {
    parts.push(
      `lastDoctors=[${state.lastDoctors.map((d, i) => `${i + 1}:${d.id} "${d.name}" (${d.specialty})`).join('; ')}]`
    );
  }
  if (state.lastServices.length > 0) {
    parts.push(
      `lastServices=[${state.lastServices.map((s, i) => `${i + 1}:${s.id} "${s.name}" ${s.durationMinutes}m`).join('; ')}]`
    );
  }
  if (state.lastSlots.length > 0) {
    parts.push(
      `lastSlots=[${state.lastSlots.slice(0, 8).map((s, i) => `${i + 1}:${s.displayTime} ${s.date} (${s.start})`).join('; ')}]`
    );
  }
  if (state.lastAppointments.length > 0) {
    parts.push(
      `lastAppointments=[${state.lastAppointments.slice(0, 6).map((a, i) => `${i + 1}:${a.id} "${a.serviceName}" with ${a.doctorName} @ ${a.appointmentDate} [${a.status}/${a.confirmationStatus}]`).join('; ')}]`
    );
  }
  const pending = getActivePendingConfirmation(state);
  if (pending) {
    parts.push(`pendingConfirmation=${pending.action} ("${pending.summary}")`);
  }
  return parts.join('\n');
}
