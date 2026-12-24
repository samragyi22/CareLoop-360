import { Stamp, type StampTone } from './ui';

export type BadgeTone = 'ok' | 'warn' | 'error' | 'info' | 'neutral';

const TONES: Record<BadgeTone, StampTone> = {
  ok: 'good',
  warn: 'wait',
  error: 'alert',
  info: 'pen',
  neutral: 'mute',
};

// Statuses are shown as rubber stamps. Kept under its old name for the pages that already use it.
export function StatusPill({ label, tone = 'neutral' }: { label: string; tone?: BadgeTone }) {
  return <Stamp tone={TONES[tone]}>{label.replace(/_/g, ' ')}</Stamp>;
}

export function getAppointmentStatusTone(status: string): BadgeTone {
  switch (status) {
    case 'CONFIRMED':
    case 'COMPLETED':
      return 'ok';
    case 'REQUESTED':
    case 'PENDING':
      return 'warn';
    case 'RESCHEDULED':
      return 'info';
    case 'CANCELLED':
    case 'REJECTED':
    case 'NO_SHOW':
      return 'error';
    default:
      return 'neutral';
  }
}

// What a patient or receptionist would call each state, rather than the stored code.
export function getAppointmentStatusLabel(status: string): string {
  switch (status) {
    case 'REQUESTED':
      return 'Requested';
    case 'PENDING':
      return 'Under review';
    case 'CONFIRMED':
      return 'Confirmed';
    case 'RESCHEDULED':
      return 'Moved';
    case 'CANCELLED':
      return 'Cancelled';
    case 'REJECTED':
      return 'Declined';
    case 'COMPLETED':
      return 'Seen';
    case 'NO_SHOW':
      return 'No-show';
    default:
      return status;
  }
}

export function getConfirmationLabel(confirmationStatus: string): string {
  switch (confirmationStatus) {
    case 'PROVIDER_CONFIRMED':
      return 'Provider confirmed';
    case 'CLINIC_CONFIRMED':
      return 'Clinic confirmed';
    case 'PENDING_PROVIDER':
      return 'Pending provider';
    case 'FAILED':
      return 'Failed';
    default:
      return 'Unconfirmed';
  }
}

export function getVerificationTone(status: string): BadgeTone {
  switch (status) {
    case 'VERIFIED':
      return 'ok';
    case 'PENDING':
      return 'warn';
    case 'REJECTED':
    case 'SUSPENDED':
      return 'error';
    default:
      return 'neutral';
  }
}
