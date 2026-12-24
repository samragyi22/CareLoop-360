import { API_BASE_URL, api } from './api';

export interface VoiceStatus {
  configured: boolean;
  missingProviders: string[];
  sttModel: string;
  ttsModel: string;
  llmModel: string;
  supportedLanguages: string[];
  llmBudget?: Array<{ model: string; remainingRequests: number | null; available: boolean }>;
}

export interface VoiceSessionTicket {
  ticket: string;
  expiresInMs: number;
  wsPath: string;
  supportedLanguages: string[];
}

export async function fetchVoiceStatus(): Promise<VoiceStatus> {
  const { data } = await api.get<{ success: boolean; data: VoiceStatus }>('/voice/status');
  return data.data;
}

// Pass `outreachId` when the patient is answering a call CareLoop placed for their clinic.
export async function createVoiceSession(outreachId?: string): Promise<VoiceSessionTicket> {
  const { data } = await api.post<{ success: boolean; data: VoiceSessionTicket }>(
    '/voice/session',
    outreachId ? { outreachId } : {}
  );
  return data.data;
}

export function buildVoiceWsUrl(wsPath: string): string {
  const base = new URL(API_BASE_URL);
  const protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${base.host}${wsPath}`;
}
