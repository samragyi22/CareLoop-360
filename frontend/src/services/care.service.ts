// Everything between the clinic and the patient that is not an appointment: the response queue,
// calls CareLoop places for the clinic, the patient chart, staff tasks and the figures.
import type { PhoneRing } from '../utils/phoneRing';
import { api } from './api';
import type { ConsentRecord, DoctorRecord, PaginatedResult, PatientProfileRecord } from './types';

type Envelope<T> = { success: boolean; data: T };

export interface PatientRef {
  _id: string;
  preferredLanguage?: string;
  timezone?: string;
  userId: { name: string; phone: string | null; email: string };
}

export type EscalationUrgency = 'LOW' | 'MEDIUM' | 'HIGH' | 'EMERGENCY';
export type EscalationStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
export type EscalationCategory =
  | 'CLINICAL_QUESTION'
  | 'URGENT_SYMPTOMS'
  | 'EMERGENCY'
  | 'STAFF_REQUEST'
  | 'MISSING_INFO'
  | 'BOOKING_ISSUE';

export interface QueueItem {
  _id: string;
  patientId: PatientRef | null;
  clinicId: string | null;
  reasonCategory: EscalationCategory;
  urgency: EscalationUrgency;
  summary: string;
  patientQuestion: string;
  status: EscalationStatus;
  response: string;
  respondedAt: string | null;
  responseOutreachId: string | null;
  sourceOutreachId: string | null;
  createdAt: string;
}

export type OutreachKind = 'INSTRUCTION' | 'DOCTOR_REPLY' | 'FOLLOW_UP' | 'APPOINTMENT_REMINDER';
export type OutreachCategory = 'CLINIC_VISIT' | 'APPOINTMENT_UPDATE' | 'PREPARATION' | 'MEDICATION' | 'GENERAL';
export type OutreachStatus =
  | 'SCHEDULED'
  | 'DUE'
  | 'ACKNOWLEDGED'
  | 'COMPLETED'
  | 'NEEDS_CLARIFICATION'
  | 'MISSED'
  | 'CANCELLED';

export interface OutreachRecord {
  _id: string;
  patientId: PatientRef | null;
  doctorId: { _id: string; name: string } | null;
  kind: OutreachKind;
  category: OutreachCategory;
  message: string;
  questions: string[];
  scheduledFor: string;
  expiresAt: string;
  status: OutreachStatus;
  attempts: Array<{ at: string; outcome: string }>;
  deliveredAt: string | null;
  comprehension: 'NOT_CHECKED' | 'UNDERSTOOD' | 'CONFUSED';
  patientResponse: string;
  healthUpdateId: { _id: string; answers: Array<{ question: string; answer: string }>; flagged: boolean } | null;
  shareWithCaregiver: boolean;
  createdAt: string;
}

export interface HealthUpdateRecord {
  _id: string;
  patientId: PatientRef | null;
  source: 'VOICE_CALL' | 'FOLLOW_UP_CALL' | 'CLINIC_NOTE';
  summary: string;
  symptoms: Array<{ name: string; severity: string; duration: string }>;
  answers: Array<{ question: string; answer: string }>;
  flagged: boolean;
  reviewedAt: string | null;
  createdAt: string;
}

export interface TaskRecord {
  _id: string;
  patientId: PatientRef | null;
  title: string;
  note: string;
  dueAt: string | null;
  status: 'OPEN' | 'DONE';
  assignedToUserId: { _id: string; name: string } | null;
  completedAt: string | null;
  createdAt: string;
}

export interface CaregiverRecord {
  _id: string;
  name: string;
  relationship: string;
  phone: string;
  canReceiveUpdates: boolean;
  canManageAppointments: boolean;
  status: 'AUTHORIZED' | 'REVOKED';
  authorizedAt: string;
  revokedAt: string | null;
}

export interface CareSummary {
  counts: {
    openQueue: number;
    urgentQueue: number;
    missedCalls: number;
    needsClarification: number;
    waitingCalls: number;
    unreviewedUpdates: number;
    openTasks: number;
  };
  queue: QueueItem[];
  healthUpdates: HealthUpdateRecord[];
  attentionCalls: OutreachRecord[];
}

export interface TimelineEntry {
  id: string;
  at: string;
  type: 'HEALTH_UPDATE' | 'CALL' | 'APPOINTMENT' | 'CLINIC_CALL' | 'QUESTION';
  title: string;
  detail: string;
  tone: 'plain' | 'attention' | 'urgent' | 'good';
  data: Record<string, any>;
}

export interface PatientChart {
  patient: PatientProfileRecord;
  consents: ConsentRecord[];
  caregivers: CaregiverRecord[];
  timeline: TimelineEntry[];
  openTasks: TaskRecord[];
}

export interface CareAnalytics {
  days: number;
  series: Array<{ date: string; inbound: number; outbound: number }>;
  calls: {
    total: number;
    inbound: number;
    outbound: number;
    averageDurationMs: number | null;
    languages: Record<string, number>;
  };
  handledByCareLoop: {
    appointmentsRequested: number;
    appointmentsMoved: number;
    appointmentsCancelled: number;
    healthUpdates: number;
    messagesDelivered: number;
  };
  escalation: {
    callsEscalated: number;
    rate: number | null;
    raised: number;
    open: number;
    urgent: number;
    medianResponseMs: number | null;
  };
  clinicCalls: {
    delivered: number;
    missed: number;
    waiting: number;
    completionRate: number | null;
    understood: number;
    neededClarification: number;
  };
  reliability: { savesChecked: number; savesVerified: number; toolCalls: number; toolFailures: number };
}

// --- Clinic ---

export async function fetchCareSummary() {
  const { data } = await api.get<Envelope<CareSummary>>('/clinic/me/care-summary');
  return data.data;
}

export async function fetchClinicAnalytics(days = 14) {
  const { data } = await api.get<Envelope<CareAnalytics>>('/clinic/me/analytics', { params: { days } });
  return data.data;
}

export async function fetchAdminAnalytics(days = 14) {
  const { data } = await api.get<Envelope<CareAnalytics>>('/admin/analytics', { params: { days } });
  return data.data;
}

export async function fetchQueue(params: { status?: EscalationStatus; page?: number; limit?: number }) {
  const { data } = await api.get<Envelope<PaginatedResult<QueueItem>>>('/clinic/me/escalations', { params });
  return data.data;
}

export async function setQueueStatus(escalationId: string, status: EscalationStatus) {
  const { data } = await api.patch<Envelope<{ escalation: QueueItem }>>(
    `/clinic/me/escalations/${escalationId}`,
    { status }
  );
  return data.data.escalation;
}

export async function respondToQueueItem(
  escalationId: string,
  payload: { response: string; doctorId?: string; deliverByCall: boolean }
) {
  const { data } = await api.post<Envelope<{ escalation: QueueItem; phone: PhoneRing | null }>>(
    `/clinic/me/escalations/${escalationId}/respond`,
    payload
  );
  return data.data;
}

export async function fetchClinicCalls(params: {
  view?: 'all' | 'waiting' | 'attention' | 'done';
  patientId?: string;
  page?: number;
  limit?: number;
}) {
  const { data } = await api.get<Envelope<PaginatedResult<OutreachRecord>>>('/clinic/me/outreach', { params });
  return data.data;
}

export async function placeCall(payload: {
  patientId: string;
  kind: 'INSTRUCTION' | 'FOLLOW_UP';
  category?: OutreachCategory;
  message?: string;
  questions?: string[];
  doctorId?: string;
  scheduledFor?: string;
  shareWithCaregiver?: boolean;
}) {
  // `phone` is null when the call is set for later.
  const { data } = await api.post<Envelope<{ outreach: OutreachRecord; phone: PhoneRing | null }>>(
    '/clinic/me/outreach',
    payload
  );
  return data.data;
}

export async function cancelCall(outreachId: string) {
  await api.post(`/clinic/me/outreach/${outreachId}/cancel`);
}

export async function retryCall(outreachId: string) {
  const { data } = await api.post<Envelope<{ phone: PhoneRing }>>(`/clinic/me/outreach/${outreachId}/retry`);
  return data.data.phone;
}

export async function ringNow(outreachId: string) {
  const { data } = await api.post<Envelope<{ phone: PhoneRing }>>(`/clinic/me/outreach/${outreachId}/ring`);
  return data.data.phone;
}

export async function fetchPatientChart(patientId: string) {
  const { data } = await api.get<Envelope<PatientChart>>(`/clinic/me/patients/${patientId}/chart`);
  return data.data;
}

export async function addClinicNote(patientId: string, summary: string) {
  await api.post(`/clinic/me/patients/${patientId}/notes`, { summary });
}

export async function fetchUnreviewedUpdates() {
  const { data } = await api.get<Envelope<PaginatedResult<HealthUpdateRecord>>>('/clinic/me/health-updates', {
    params: { unreviewed: 'true', limit: 30 },
  });
  return data.data;
}

export async function markUpdateReviewed(healthUpdateId: string) {
  await api.post(`/clinic/me/health-updates/${healthUpdateId}/review`);
}

export async function fetchTasks(status?: 'OPEN' | 'DONE') {
  const { data } = await api.get<Envelope<{ items: TaskRecord[] }>>('/clinic/me/tasks', {
    params: status ? { status } : undefined,
  });
  return data.data.items;
}

export async function createTask(payload: {
  title: string;
  note?: string;
  patientId?: string;
  dueAt?: string;
  assignedToUserId?: string;
}) {
  const { data } = await api.post<Envelope<{ task: TaskRecord }>>('/clinic/me/tasks', payload);
  return data.data.task;
}

export async function setTaskStatus(taskId: string, status: 'OPEN' | 'DONE') {
  await api.patch(`/clinic/me/tasks/${taskId}`, { status });
}

export async function fetchClinicStaff() {
  const { data } = await api.get<Envelope<{ items: Array<{ _id: string; name: string; email: string }> }>>(
    '/clinic/me/staff'
  );
  return data.data.items;
}

export async function fetchClinicDoctorOptions() {
  const { data } = await api.get<Envelope<PaginatedResult<DoctorRecord>>>('/clinic/me/doctors', {
    params: { limit: 50 },
  });
  return data.data.items.filter((d) => d.active);
}

// --- Patient ---

export interface PatientCallHistoryItem {
  _id: string;
  kind: OutreachKind;
  category: OutreachCategory;
  message: string;
  questions: string[];
  status: OutreachStatus;
  deliveredAt: string | null;
  scheduledFor: string;
  clinicId: { _id: string; name: string } | null;
  doctorId: { _id: string; name: string } | null;
  patientResponse: string;
  comprehension: string;
}

export async function fetchMyClinicCalls() {
  const { data } = await api.get<Envelope<{ waiting: number; history: PatientCallHistoryItem[] }>>(
    '/patient/me/outreach'
  );
  return data.data;
}

export async function ringMyPhone() {
  const { data } = await api.post<Envelope<{ phone: PhoneRing }>>('/patient/me/ring-my-phone');
  return data.data.phone;
}

export interface PatientCareRecord {
  questions: Array<{
    _id: string;
    patientQuestion: string;
    summary: string;
    status: EscalationStatus;
    response: string;
    respondedAt: string | null;
    createdAt: string;
    reasonCategory: EscalationCategory;
    clinicId: { _id: string; name: string } | null;
  }>;
  healthUpdates: Array<{
    _id: string;
    summary: string;
    symptoms: Array<{ name: string; severity: string; duration: string }>;
    answers: Array<{ question: string; answer: string }>;
    source: string;
    createdAt: string;
    clinicId: { _id: string; name: string } | null;
  }>;
  calls: Array<{
    _id: string;
    direction: 'INBOUND' | 'OUTBOUND';
    startedAt: string;
    durationMs: number;
    summary: string;
    outcomes: Array<{ type: string; label: string }>;
  }>;
}

export async function fetchMyCareRecord() {
  const { data } = await api.get<Envelope<PatientCareRecord>>('/patient/me/care-record');
  return data.data;
}

export async function fetchMyCaregivers() {
  const { data } = await api.get<Envelope<{ items: CaregiverRecord[] }>>('/patient/me/caregivers');
  return data.data.items;
}

export async function authorizeCaregiver(payload: {
  name: string;
  relationship: string;
  phone: string;
  canReceiveUpdates?: boolean;
  canManageAppointments?: boolean;
}) {
  const { data } = await api.post<Envelope<{ caregiver: CaregiverRecord }>>('/patient/me/caregivers', payload);
  return data.data.caregiver;
}

export async function revokeCaregiver(caregiverId: string) {
  await api.delete(`/patient/me/caregivers/${caregiverId}`);
}
