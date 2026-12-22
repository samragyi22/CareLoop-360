import { api } from './api';
import type {
  AppointmentRecord,
  ClinicRecord,
  CommunicationChannel,
  ConsentPurpose,
  ConsentRecord,
  ConsentStatus,
  DoctorRecord,
  PaginatedResult,
  PatientProfileRecord,
  ServiceRecord,
  TimeSlot,
} from './types';

export interface PatientDashboardData {
  patient: PatientProfileRecord;
  stats: {
    upcomingCount: number;
    pendingRequests: number;
    confirmedUpcoming: number;
    grantedConsents: number;
  };
  upcomingAppointments: AppointmentRecord[];
  recentAppointments: AppointmentRecord[];
}

export async function fetchPatientOverview() {
  const { data } = await api.get<{ success: boolean; data: PatientDashboardData }>('/patient/me');
  return data.data;
}

export async function updatePatientProfile(payload: {
  name?: string;
  phone?: string | null;
  preferredLanguage?: string;
  timezone?: string;
  communicationPreferences?: {
    voiceCalls?: boolean;
    sms?: boolean;
    email?: boolean;
    preferredCallWindow?: { start: string; end: string } | null;
  };
}) {
  const { data } = await api.patch<{ success: boolean; data: { patient: PatientProfileRecord } }>(
    '/patient/me',
    payload
  );
  return data.data.patient;
}

export async function fetchPatientConsents() {
  const { data } = await api.get<{ success: boolean; data: { consents: ConsentRecord[] } }>(
    '/patient/me/consents'
  );
  return data.data.consents;
}

export async function savePatientConsent(payload: {
  consentPurpose: ConsentPurpose;
  communicationChannel: CommunicationChannel;
  status: ConsentStatus;
}) {
  const { data } = await api.put<{ success: boolean; data: { consent: ConsentRecord } }>(
    '/patient/me/consents',
    payload
  );
  return data.data.consent;
}

export async function fetchPatientAppointments(params: {
  scope?: 'upcoming' | 'history' | 'all';
  status?: string;
  page?: number;
  limit?: number;
}) {
  const { data } = await api.get<{
    success: boolean;
    data: PaginatedResult<AppointmentRecord>;
  }>('/patient/me/appointments', { params });
  return data.data;
}

export async function requestAppointment(payload: {
  clinicId: string;
  doctorId: string;
  serviceId: string;
  appointmentDate: string;
  timezone: string;
  reason?: string;
}) {
  const { data } = await api.post<{
    success: boolean;
    data: { appointment: AppointmentRecord };
  }>('/patient/me/appointments', payload);
  return data.data.appointment;
}

export async function rescheduleAppointment(
  appointmentId: string,
  payload: { appointmentDate: string; timezone?: string; reason?: string }
) {
  const { data } = await api.patch<{
    success: boolean;
    data: { appointment: AppointmentRecord };
  }>(`/patient/me/appointments/${appointmentId}/reschedule`, payload);
  return data.data.appointment;
}

export async function cancelAppointment(appointmentId: string, reason?: string) {
  const { data } = await api.patch<{
    success: boolean;
    data: { appointment: AppointmentRecord };
  }>(`/patient/me/appointments/${appointmentId}/cancel`, { reason });
  return data.data.appointment;
}

export async function fetchVerifiedClinics(search = '') {
  const { data } = await api.get<{
    success: boolean;
    data: PaginatedResult<ClinicRecord>;
  }>('/catalog/clinics', { params: { search, limit: 50 } });
  return data.data.items;
}

export async function fetchCatalogDoctors(clinicId: string) {
  const { data } = await api.get<{ success: boolean; data: { items: DoctorRecord[] } }>(
    `/catalog/clinics/${clinicId}/doctors`
  );
  return data.data.items;
}

export async function fetchCatalogServices(clinicId: string) {
  const { data } = await api.get<{ success: boolean; data: { items: ServiceRecord[] } }>(
    `/catalog/clinics/${clinicId}/services`
  );
  return data.data.items;
}

export async function fetchDoctorSlots(doctorId: string, serviceId: string, date: string) {
  const { data } = await api.get<{
    success: boolean;
    data: { slots: TimeSlot[]; durationMinutes: number };
  }>(`/catalog/doctors/${doctorId}/slots`, {
    params: { serviceId, date },
  });
  return data.data;
}
