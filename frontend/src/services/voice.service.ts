import { API_BASE_URL, api } from './api';

export interface VoiceStatus {
  configured: boolean;
  missingProviders: string[];
  sttModel: string;
  ttsModel: string;
  llmModel: string;
  supportedLanguages: string[];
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

export async function createVoiceSession(): Promise<VoiceSessionTicket> {
  const { data } = await api.post<{ success: boolean; data: VoiceSessionTicket }>(
    '/voice/session'
  );
  return data.data;
}

export function buildVoiceWsUrl(wsPath: string): string {
  const base = new URL(API_BASE_URL);
  const protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${base.host}${wsPath}`;
}
