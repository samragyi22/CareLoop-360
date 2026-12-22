import { api } from './api';
import type { ClinicRecord, ClinicVerificationStatus, PaginatedResult } from './types';

export interface AdminAuditEntry {
  _id: string;
  actorUserId?: string | null;
  actorRole: string | null;
  action: string;
  resourceType: string | null;
  resourceId: string | null;
  ipAddress?: string | null;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface AdminOverviewData {
  counts: {
    users: number;
    patients: number;
    clinicStaff: number;
    admins: number;
    clinics: number;
    verifiedClinics: number;
    pendingClinics: number;
    doctors: number;
    services: number;
    appointments: number;
    pendingAppointments: number;
  };
  recentAuditLogs: AdminAuditEntry[];
}

export interface AdminUserRecord {
  _id: string;
  name: string;
  email: string;
  phone: string | null;
  role: 'PATIENT' | 'CLINIC_STAFF' | 'ADMIN';
  status: 'ACTIVE' | 'SUSPENDED' | 'PENDING';
  clinicId: { _id: string; name: string; verificationStatus: string } | null;
  createdAt: string;
}

export async function fetchAdminOverview() {
  const { data } = await api.get<{ success: boolean; data: AdminOverviewData }>('/admin/overview');
  return data.data;
}

export async function fetchAdminClinics(params: {
  page?: number;
  limit?: number;
  search?: string;
  verificationStatus?: string;
}) {
  const { data } = await api.get<{ success: boolean; data: PaginatedResult<ClinicRecord> }>(
    '/admin/clinics',
    { params }
  );
  return data.data;
}

export async function createAdminClinic(payload: {
  name: string;
  address: {
    street: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
  };
  contactDetails: {
    phone: string;
    email: string;
    website?: string;
  };
  verificationStatus?: ClinicVerificationStatus;
}) {
  const { data } = await api.post<{ success: boolean; data: { clinic: ClinicRecord } }>(
    '/admin/clinics',
    payload
  );
  return data.data.clinic;
}

export async function updateAdminClinic(
  clinicId: string,
  payload: {
    name?: string;
    address?: Partial<ClinicRecord['address']>;
    contactDetails?: Partial<ClinicRecord['contactDetails']>;
    verificationStatus?: ClinicVerificationStatus;
  }
) {
  const { data } = await api.patch<{ success: boolean; data: { clinic: ClinicRecord } }>(
    `/admin/clinics/${clinicId}`,
    payload
  );
  return data.data.clinic;
}

export async function fetchAdminUsers(params: {
  page?: number;
  limit?: number;
  role?: string;
  status?: string;
  search?: string;
}) {
  const { data } = await api.get<{ success: boolean; data: PaginatedResult<AdminUserRecord> }>(
    '/admin/users',
    { params }
  );
  return data.data;
}

export async function provisionClinicStaff(payload: {
  name: string;
  email: string;
  phone?: string;
  password: string;
  clinicId: string;
}) {
  const { data } = await api.post<{ success: boolean; data: { user: AdminUserRecord } }>(
    '/admin/users/clinic-staff',
    payload
  );
  return data.data.user;
}

export async function updateAdminUserStatus(
  userId: string,
  status: 'ACTIVE' | 'SUSPENDED' | 'PENDING'
) {
  const { data } = await api.patch<{ success: boolean; data: { user: AdminUserRecord } }>(
    `/admin/users/${userId}/status`,
    { status }
  );
  return data.data.user;
}

export async function assignUserClinic(userId: string, clinicId: string) {
  const { data } = await api.patch<{ success: boolean; data: { user: AdminUserRecord } }>(
    `/admin/users/${userId}/clinic`,
    { clinicId }
  );
  return data.data.user;
}

export async function fetchAdminAuditLogs(params: {
  page?: number;
  limit?: number;
  action?: string;
  actorRole?: string;
}) {
  const { data } = await api.get<{ success: boolean; data: PaginatedResult<AdminAuditEntry> }>(
    '/admin/audit-logs',
    { params }
  );
  return data.data;
}
