import { api } from './api';

export type UserRole = 'PATIENT' | 'CLINIC_STAFF' | 'ADMIN';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: UserRole;
  status: string;
  clinicId: string | null;
  patientId: string | null;
}

export interface AuthPayload {
  accessToken: string;
  user: AuthUser;
}

export interface HealthResponse {
  success: boolean;
  status: 'ok' | 'degraded';
  service: string;
  timestamp: string;
  database: {
    connected: boolean;
    state: string;
  };
}

export interface RegisterRequest {
  name: string;
  email: string;
  phone?: string;
  password: string;
  preferredLanguage?: string;
  timezone?: string;
}

export async function loginRequest(email: string, password: string): Promise<AuthPayload> {
  const { data } = await api.post<{ success: boolean; data: AuthPayload }>('/auth/login', {
    email,
    password,
  });
  return data.data;
}

export async function registerRequest(payload: RegisterRequest): Promise<AuthPayload> {
  const { data } = await api.post<{ success: boolean; data: AuthPayload }>(
    '/auth/register',
    payload
  );
  return data.data;
}

export async function refreshSessionRequest(): Promise<AuthPayload> {
  const { data } = await api.post<{ success: boolean; data: AuthPayload }>('/auth/refresh');
  return data.data;
}

export async function logoutRequest(): Promise<void> {
  await api.post('/auth/logout');
}

export async function getHealthStatus(): Promise<HealthResponse> {
  const { data } = await api.get<HealthResponse>('/health');
  return data;
}
