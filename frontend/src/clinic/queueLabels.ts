import type { StampTone } from '../components/ui';
import type { EscalationCategory, EscalationUrgency, OutreachKind, OutreachStatus } from '../services/care.service';

export const CATEGORY_LABEL: Record<EscalationCategory, string> = {
  CLINICAL_QUESTION: 'Question for a clinician',
  URGENT_SYMPTOMS: 'Urgent symptoms',
  EMERGENCY: 'Emergency wording',
  STAFF_REQUEST: 'Wants to speak to staff',
  MISSING_INFO: 'Did not understand a message',
  BOOKING_ISSUE: 'Booking could not be completed',
};

export const URGENCY: Record<EscalationUrgency, { label: string; tone: StampTone; rank: number }> = {
  EMERGENCY: { label: 'Emergency', tone: 'solid', rank: 0 },
  HIGH: { label: 'Urgent', tone: 'alert', rank: 1 },
  MEDIUM: { label: 'Normal', tone: 'mute', rank: 2 },
  LOW: { label: 'When free', tone: 'mute', rank: 3 },
};

export const CALL_KIND: Record<OutreachKind, string> = {
  INSTRUCTION: 'Message',
  DOCTOR_REPLY: 'Reply to a question',
  FOLLOW_UP: 'Check-in',
  APPOINTMENT_REMINDER: 'Reminder',
};

export const CALL_STATUS: Record<OutreachStatus, { label: string; tone: StampTone }> = {
  SCHEDULED: { label: 'Scheduled', tone: 'mute' },
  DUE: { label: 'Ringing', tone: 'pen' },
  ACKNOWLEDGED: { label: 'Heard and understood', tone: 'good' },
  COMPLETED: { label: 'Answered', tone: 'good' },
  NEEDS_CLARIFICATION: { label: 'Patient had a question', tone: 'wait' },
  MISSED: { label: 'Not reached', tone: 'alert' },
  CANCELLED: { label: 'Withdrawn', tone: 'mute' },
};
