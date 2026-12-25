import type { InteractionOutcomeType } from '../models/Interaction';
import type { VoiceTicketIdentity } from '../voice/tickets';

// The orchestrator (CentralSupervisor) delegates each turn to one of these.
export type AgentType =
  | 'INTAKE'
  | 'APPOINTMENT'
  | 'INFORMATION'
  | 'FOLLOW_UP'
  | 'HUMAN_ESCALATION'
  | 'VERIFICATION'
  | 'GENERAL';

export type ReplyLanguage = 'hi' | 'hinglish' | 'en';

export type ConfirmationAction = 'BOOK' | 'RESCHEDULE' | 'CANCEL';

export interface PendingConfirmation {
  id: string;
  action: ConfirmationAction;
  idempotencyKey: string;
  summary: string;
  payload:
    | {
        action: 'BOOK';
        clinicId: string;
        clinicName: string;
        doctorId: string;
        doctorName: string;
        serviceId: string;
        serviceName: string;
        appointmentDate: string;
        timezone: string;
        displayTime: string;
        reason?: string;
      }
    | {
        action: 'RESCHEDULE';
        appointmentId: string;
        clinicName: string;
        doctorName: string;
        serviceName: string;
        appointmentDate: string;
        timezone: string;
        displayTime: string;
        reason?: string;
      }
    | {
        action: 'CANCEL';
        appointmentId: string;
        clinicName: string;
        doctorName: string;
        serviceName: string;
        appointmentDate: string;
        timezone: string;
        reason?: string;
      };
  createdAt: number;
  expiresAt: number;
}

export interface CompactClinic {
  id: string;
  name: string;
  city: string;
  state: string;
  country: string;
  phone: string;
  email: string;
  verificationStatus: string;
}

export interface CompactDoctor {
  id: string;
  clinicId: string;
  clinicName: string;
  name: string;
  specialty: string;
}

export interface CompactService {
  id: string;
  clinicId: string;
  name: string;
  specialty: string;
  durationMinutes: number;
  description: string;
  preparationInstructions: string;
}

export interface CompactSlot {
  start: string;
  end: string;
  timezone: string;
  displayTime: string;
  date: string;
  doctorId: string;
  serviceId: string;
}

export interface CompactAppointment {
  id: string;
  clinicId: string;
  clinicName: string;
  doctorId: string;
  doctorName: string;
  serviceId: string;
  serviceName: string;
  appointmentDate: string;
  durationMinutes: number;
  timezone: string;
  status: string;
  confirmationStatus: string;
  preparationInstructions: string;
}

// What a tool found, in a shape the reply templates can say aloud without another model call.
export type ReplyView =
  | { kind: 'CONFIRM' }
  | {
      kind: 'SLOTS';
      doctorName: string;
      // Said along with the name when the doctor was found from what the patient needs, not by name.
      doctorSpecialty?: string;
      date: string;
      timezone: string;
      times: string[];
      totalOpen: number;
      requestedTime?: string;
      moving: boolean;
    }
  | {
      kind: 'NO_SLOTS';
      doctorName: string;
      date: string;
      timezone: string;
      nextDate?: string;
      nextTimes?: string[];
      moving: boolean;
    }
  // `noSpecialty` is the kind of doctor asked for when nobody here is one: the doctors listed are
  // then simply everyone who is available.
  | { kind: 'CHOOSE_DOCTOR'; doctors: CompactDoctor[]; notFound?: string; noSpecialty?: string }
  | { kind: 'NO_DOCTORS' }
  | { kind: 'CHOOSE_SERVICE'; doctorName: string; services: string[] }
  | { kind: 'EXISTING_APPOINTMENT'; appointment: CompactAppointment }
  | { kind: 'DOCTORS'; doctors: CompactDoctor[]; noSpecialty?: string }
  | { kind: 'CLINICS'; clinics: CompactClinic[] }
  | {
      kind: 'CLINIC_INFO';
      clinic: CompactClinic;
      street: string;
      hours: { days: number[]; start: string; end: string } | null;
      doctorCount: number;
      services: string[];
    }
  | { kind: 'SERVICES'; clinicName: string; services: Array<{ name: string; minutes: number }> }
  | { kind: 'APPOINTMENTS'; appointments: CompactAppointment[] }
  | { kind: 'CHOOSE_APPOINTMENT'; appointments: CompactAppointment[]; action: 'MOVE' | 'CANCEL' }
  | { kind: 'NO_APPOINTMENTS' }
  | { kind: 'PREP'; serviceName: string; instructions: string | null }
  | { kind: 'HEALTH_UPDATE_SAVED'; clinicName: string | null; questionSent: boolean }
  | { kind: 'QUESTION_SENT'; clinicName: string | null }
  | { kind: 'STAFF_REQUEST_SENT'; clinicName: string | null }
  | { kind: 'SLOT_NOT_OFFERED' }
  | { kind: 'ASK_DATE'; doctorName: string };

export interface SlotPurpose {
  kind: 'BOOK' | 'RESCHEDULE';
  appointmentId?: string;
  reason?: string;
}

export interface ConversationState {
  activeAgent: AgentType | null;
  workflowStep:
    | 'IDLE'
    | 'DISCOVERING'
    | 'CHECKING_AVAILABILITY'
    | 'AWAITING_CONFIRMATION'
    | 'DELIVERING_MESSAGE'
    | 'ESCALATED';
  language: ReplyLanguage;
  specialty: string | null;
  preferredDate: string | null;

  lastClinics: CompactClinic[];
  lastDoctors: CompactDoctor[];
  lastServices: CompactService[];
  lastSlots: CompactSlot[];
  // The times actually read out, in order, so "the second one" can be resolved.
  offeredTimes: string[];
  lastAppointments: CompactAppointment[];
  slotPurpose: SlotPurpose | null;

  selectedClinic: CompactClinic | null;
  selectedDoctor: CompactDoctor | null;
  selectedService: CompactService | null;
  selectedAppointment: CompactAppointment | null;

  pendingConfirmation: PendingConfirmation | null;
  // Set only by the backend when the patient explicitly says yes to the confirmation that was
  // read out. The model can never set it.
  confirmationVerifiedForId: string | null;
}

// Anything worth showing in the live call worksheet or keeping in the call record.
export type TraceEvent =
  | { type: 'agent'; agent: AgentType }
  | { type: 'step'; agent: AgentType; tool: string; ok: boolean; label: string }
  | { type: 'outcome'; outcome: InteractionOutcomeType; refId: string | null; label: string };

export interface AgentContext {
  sessionId: string;
  identity: VoiceTicketIdentity;
  role: 'PATIENT' | 'CLINIC_STAFF' | 'ADMIN';
  meta: { ipAddress: string | null; userAgent: string | null };
  state: ConversationState;
  signal: AbortSignal;
  // The patient's words for this turn, for tools that must record them exactly.
  utterance: string;
  emit: (event: TraceEvent) => void;
}

export type ToolResult<T = unknown> =
  | { ok: true; data: T; view?: ReplyView; note?: string }
  | { ok: false; errorCode: string; message: string; view?: ReplyView; note?: string };
