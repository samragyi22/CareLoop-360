import type http from 'http';
import WebSocket, { WebSocketServer } from 'ws';
import { env } from '../config/env';
import { recordAuditLog } from '../services/audit.service';
import { logger } from '../utils/logger';
import { consumeVoiceTicket } from './tickets';
import { VoiceSession } from './voiceSession';

const VOICE_WS_PATH = '/api/v1/voice/ws';
const AUTH_TIMEOUT_MS = 5_000;
const MAX_CONCURRENT_SESSIONS = 50;

let wss: WebSocketServer | null = null;
const activeSessionsByPatient = new Map<string, VoiceSession>();

export function getVoiceProviderReadiness(): {
  configured: boolean;
  missingProviders: string[];
  sttModel: string;
  ttsModel: string;
  llmModel: string;
  supportedLanguages: string[];
} {
  const missingProviders: string[] = [];
  if (!env.DEEPGRAM_API_KEY) missingProviders.push('DEEPGRAM_API_KEY');
  if (!env.GROQ_API_KEY) missingProviders.push('GROQ_API_KEY');

  const isFlux = env.DEEPGRAM_TTS_MODEL.toLowerCase().startsWith('flux-');
  const supportedLanguages = isFlux ? ['en', 'hi'] : ['en'];

  return {
    configured: missingProviders.length === 0,
    missingProviders,
    sttModel: env.DEEPGRAM_STT_MODEL,
    ttsModel: env.DEEPGRAM_TTS_MODEL,
    llmModel: env.GROQ_MODEL,
    supportedLanguages,
  };
}

export function attachVoiceGateway(server: http.Server): void {
  wss = new WebSocketServer({
    server,
    path: VOICE_WS_PATH,
    maxPayload: 128 * 1024,
    verifyClient(info, done) {
      const origin = info.req.headers.origin;
      if (origin) {
        const normalized = origin.replace(/\/+$/, '');
        if (!env.allowedOrigins.includes(normalized)) {
          done(false, 403, 'Origin not allowed');
          return;
        }
      }
      if (activeSessionsByPatient.size >= MAX_CONCURRENT_SESSIONS) {
        done(false, 503, 'Voice gateway at capacity');
        return;
      }
      done(true);
    },
  });

  wss.on('connection', (ws: WebSocket, req) => {
    const ipAddress = req.socket.remoteAddress ?? null;
    const userAgent =
      typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null;

    let session: VoiceSession | null = null;
    let authenticated = false;

    const authTimer = setTimeout(() => {
      if (!authenticated) {
        ws.close(4001, 'Authentication timeout');
      }
    }, AUTH_TIMEOUT_MS);

    ws.on('message', (data, isBinary) => {
      if (!authenticated) {
        if (isBinary) {
          ws.close(4001, 'Authentication required');
          return;
        }
        try {
          const msg = JSON.parse(data.toString()) as { type?: string; ticket?: string };
          if (msg.type !== 'auth' || typeof msg.ticket !== 'string') {
            ws.close(4001, 'Invalid auth message');
            return;
          }
          const identity = consumeVoiceTicket(msg.ticket);
          if (!identity) {
            void recordAuditLog({
              action: 'VOICE_WS_AUTH_REJECTED',
              resourceType: 'VOICE_SESSION',
              ipAddress,
              userAgent,
            });
            ws.close(4001, 'Invalid or expired voice session ticket');
            return;
          }

          clearTimeout(authTimer);
          authenticated = true;

          // Enforce one active live voice session per patient.
          const existing = activeSessionsByPatient.get(identity.patientId);
          if (existing) {
            existing.close('replaced_by_new_session');
          }

          session = new VoiceSession(
            ws,
            identity,
            { ipAddress, userAgent },
            (ended) => {
              if (activeSessionsByPatient.get(ended.identity.patientId) === ended) {
                activeSessionsByPatient.delete(ended.identity.patientId);
              }
            }
          );

          activeSessionsByPatient.set(identity.patientId, session);
          void session.start();
        } catch {
          ws.close(4001, 'Malformed auth message');
        }
        return;
      }

      if (!session) return;

      if (isBinary) {
        const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
        session.handleClientAudio(buf);
        return;
      }

      try {
        const msg = JSON.parse(data.toString()) as { type?: string };
        if (msg.type === 'interrupt') {
          session.handleClientInterrupt();
        } else if (msg.type === 'end') {
          session.close('client_ended');
        }
      } catch {
        // Ignore malformed control packet
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimer);
      if (session) {
        session.close('socket_closed');
      }
    });

    ws.on('error', (err) => {
      logger.warn('Voice client WebSocket error', {
        message: err instanceof Error ? err.message : 'Unknown error',
      });
      clearTimeout(authTimer);
      if (session) {
        session.close('socket_error');
      }
    });
  });

  logger.info('Voice WebSocket gateway attached', { path: VOICE_WS_PATH });
}

export async function closeVoiceGateway(): Promise<void> {
  for (const session of activeSessionsByPatient.values()) {
    session.close('server_shutdown');
  }
  activeSessionsByPatient.clear();

  if (wss) {
    await new Promise<void>((resolve) => {
      wss!.close(() => resolve());
    });
    wss = null;
  }
}
