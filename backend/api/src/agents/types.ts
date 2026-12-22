import type { VoiceTicketIdentity } from '../voice/tickets';

export type AgentType =
  | 'CLINIC_DISCOVERY'
  | 'DOCTOR_DISCOVERY'
  | 'APPOINTMENT'
  | 'CLINIC_INFO'
  | 'HUMAN_ESCALATION'
  | 'GENERAL';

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

export interface ConversationState {
  activeIntent: string | null;
  activeAgent: AgentType | null;
  workflowStep:
    | 'IDLE'
    | 'DISCOVERING_CLINIC'
    | 'DISCOVERING_DOCTOR'
    | 'SELECTING_SERVICE'
    | 'CHECKING_AVAILABILITY'
    | 'AWAITING_CONFIRMATION'
    | 'ESCALATED';
  specialty: string | null;
  locationHint: string | null;
  preferredDate: string | null;

  lastClinics: CompactClinic[];
  lastDoctors: CompactDoctor[];
  lastServices: CompactService[];
  lastSlots: CompactSlot[];
  lastAppointments: CompactAppointment[];

  selectedClinic: CompactClinic | null;
  selectedDoctor: CompactDoctor | null;
  selectedService: CompactService | null;
  selectedSlot: CompactSlot | null;
  selectedAppointment: CompactAppointment | null;

  pendingConfirmation: PendingConfirmation | null;
  // Set strictly by deterministic backend confirmation check when the user explicitly says yes
  // to an already-presented pendingConfirmation. Never settable by the LLM.
  confirmationVerifiedForId: string | null;
}

export interface AgentContext {
  sessionId: string;
  identity: VoiceTicketIdentity;
  role: 'PATIENT' | 'CLINIC_STAFF' | 'ADMIN';
  meta: { ipAddress: string | null; userAgent: string | null };
  state: ConversationState;
  signal: AbortSignal;
}

export type ToolResult<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; errorCode: string; message: string };
