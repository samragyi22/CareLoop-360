import { api } from './api';
import type {
  AppointmentRecord,
  AvailabilityRecord,
  ClinicRecord,
  ConsentRecord,
  DoctorRecord,
  PaginatedResult,
  PatientProfileRecord,
  ServiceRecord,
} from './types';

export interface ClinicDashboardData {
  clinic: ClinicRecord;
  counts: {
    doctors: number;
    activeDoctors: number;
    services: number;
    activeServices: number;
    appointments: number;
    pendingRequests: number;
    todayCount: number;
    upcomingCount: number;
  };
  todaysAppointments: AppointmentRecord[];
  upcomingAppointments: AppointmentRecord[];
  recentActivity: AppointmentRecord[];
}

export async function fetchClinicOverview() {
  const { data } = await api.get<{ success: boolean; data: ClinicDashboardData }>('/clinic/me');
  return data.data;
}

export async function fetchClinicDoctors(page = 1) {
  const { data } = await api.get<{ success: boolean; data: PaginatedResult<DoctorRecord> }>(
    '/clinic/me/doctors',
    { params: { page, limit: 25 } }
  );
  return data.data;
}

export async function createDoctor(payload: { name: string; specialty: string; active?: boolean }) {
  const { data } = await api.post<{ success: boolean; data: { doctor: DoctorRecord } }>(
    '/clinic/me/doctors',
    payload
  );
  return data.data.doctor;
}

export async function updateDoctor(
  doctorId: string,
  payload: { name?: string; specialty?: string; active?: boolean }
) {
  const { data } = await api.patch<{ success: boolean; data: { doctor: DoctorRecord } }>(
    `/clinic/me/doctors/${doctorId}`,
    payload
  );
  return data.data.doctor;
}

export async function fetchClinicServices(page = 1) {
  const { data } = await api.get<{ success: boolean; data: PaginatedResult<ServiceRecord> }>(
    '/clinic/me/services',
    { params: { page, limit: 25 } }
  );
  return data.data;
}

export async function createService(payload: {
  name: string;
  description?: string;
  specialty: string;
  durationMinutes: number;
  preparationInstructions?: string;
  active?: boolean;
}) {
  const { data } = await api.post<{ success: boolean; data: { service: ServiceRecord } }>(
    '/clinic/me/services',
    payload
  );
  return data.data.service;
}

export async function updateService(
  serviceId: string,
  payload: {
    name?: string;
    description?: string;
    specialty?: string;
    durationMinutes?: number;
    preparationInstructions?: string;
    active?: boolean;
  }
) {
  const { data } = await api.patch<{ success: boolean; data: { service: ServiceRecord } }>(
    `/clinic/me/services/${serviceId}`,
    payload
  );
  return data.data.service;
}

export async function fetchClinicAvailability(doctorId?: string) {
  const { data } = await api.get<{ success: boolean; data: { items: AvailabilityRecord[] } }>(
    '/clinic/me/availability',
    { params: doctorId ? { doctorId } : undefined }
  );
  return data.data.items;
}

export async function createAvailability(payload: {
  doctorId: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  slotDurationMinutes: number;
  timezone: string;
  active?: boolean;
}) {
  const { data } = await api.post<{
    success: boolean;
    data: { availability: AvailabilityRecord };
  }>('/clinic/me/availability', payload);
  return data.data.availability;
}

export async function updateAvailability(
  availabilityId: string,
  payload: Partial<{
    dayOfWeek: number;
    startTime: string;
    endTime: string;
    slotDurationMinutes: number;
    timezone: string;
    active: boolean;
  }>
) {
  const { data } = await api.patch<{
    success: boolean;
    data: { availability: AvailabilityRecord };
  }>(`/clinic/me/availability/${availabilityId}`, payload);
  return data.data.availability;
}

export async function deleteAvailability(availabilityId: string) {
  await api.delete(`/clinic/me/availability/${availabilityId}`);
}

export async function fetchClinicAppointments(params: {
  status?: string;
  doctorId?: string;
  page?: number;
  limit?: number;
}) {
  const { data } = await api.get<{
    success: boolean;
    data: PaginatedResult<AppointmentRecord>;
  }>('/clinic/me/appointments', { params });
  return data.data;
}

export async function fetchClinicAppointmentDetail(appointmentId: string) {
  const { data } = await api.get<{
    success: boolean;
    data: { appointment: AppointmentRecord; consents: ConsentRecord[] };
  }>(`/clinic/me/appointments/${appointmentId}`);
  return data.data;
}

export async function updateClinicAppointmentStatus(
  appointmentId: string,
  payload: {
    status: 'PENDING' | 'CONFIRMED' | 'REJECTED' | 'CANCELLED' | 'COMPLETED' | 'NO_SHOW';
    statusReason?: string;
    preparationInstructions?: string;
  }
) {
  const { data } = await api.patch<{
    success: boolean;
    data: { appointment: AppointmentRecord; consents: ConsentRecord[] };
  }>(`/clinic/me/appointments/${appointmentId}/status`, payload);
  return data.data;
}

export async function rescheduleClinicAppointment(
  appointmentId: string,
  payload: { appointmentDate: string; timezone?: string; reason?: string }
) {
  const { data } = await api.patch<{
    success: boolean;
    data: { appointment: AppointmentRecord; consents: ConsentRecord[] };
  }>(`/clinic/me/appointments/${appointmentId}/reschedule`, payload);
  return data.data;
}

export interface ClinicPatientRow {
  patient: PatientProfileRecord;
  consents: ConsentRecord[];
  appointmentCount: number;
  latestAppointmentDate: string;
}

export async function fetchClinicPatients(page = 1) {
  const { data } = await api.get<{
    success: boolean;
    data: PaginatedResult<ClinicPatientRow>;
  }>('/clinic/me/patients', { params: { page, limit: 20 } });
  return data.data;
}
