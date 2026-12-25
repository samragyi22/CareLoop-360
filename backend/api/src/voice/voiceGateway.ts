import type http from 'http';
import type { Duplex } from 'stream';
import WebSocket, { WebSocketServer } from 'ws';
import { env } from '../config/env';
import { recordAuditLog } from '../services/audit.service';
import { logger } from '../utils/logger';
import { PHONE_WS_PATH, registerActiveCallCheck } from './telephony';
import { consumeVoiceTicket } from './tickets';
import { BrowserTransport, PhoneTransport } from './transport';
import { VoiceSession } from './voiceSession';

const VOICE_WS_PATH = '/api/v1/voice/ws';
const AUTH_TIMEOUT_MS = 5_000;
const MAX_CONCURRENT_SESSIONS = 50;
const PHONE_START_TIMEOUT_MS = 10_000;

let wss: WebSocketServer | null = null;
let phoneWss: WebSocketServer | null = null;
// One conversation per patient with each agent. The two are independent: talking to the voice agent
// does not block a phone call from the clinic, and a phone call does not end the conversation.
const activeSessions = new Map<string, VoiceSession>();
const sessionKey = (channel: 'BROWSER' | 'PHONE', patientId: string) => `${channel}:${patientId}`;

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

function refuse(socket: Duplex, status: string): void {
  socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

function track(session: VoiceSession): void {
  activeSessions.set(sessionKey(session.identity.channel, session.identity.patientId), session);
}

function onSessionClosed(ended: VoiceSession): void {
  const key = sessionKey(ended.identity.channel, ended.identity.patientId);
  if (activeSessions.get(key) === ended) {
    activeSessions.delete(key);
  }
}

// Two kinds of caller share the server: the patient's browser, and Twilio carrying a phone call.
// Each gets its own socket server, chosen by path when the connection is upgraded.
export function attachVoiceGateway(server: http.Server): void {
  wss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });
  phoneWss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  registerActiveCallCheck((patientId) => activeSessions.has(sessionKey('PHONE', patientId)));

  server.on('upgrade', (req, socket, head) => {
    const path = (req.url ?? '').split('?')[0];
    if (activeSessions.size >= MAX_CONCURRENT_SESSIONS) {
      refuse(socket, '503 Service Unavailable');
      return;
    }
    if (path === VOICE_WS_PATH) {
      const origin = req.headers.origin;
      if (origin && !env.allowedOrigins.includes(origin.replace(/\/+$/, ''))) {
        refuse(socket, '403 Forbidden');
        return;
      }
      wss!.handleUpgrade(req, socket, head, (ws) => wss!.emit('connection', ws, req));
    } else if (path === PHONE_WS_PATH && env.phone.ready) {
      phoneWss!.handleUpgrade(req, socket, head, (ws) => phoneWss!.emit('connection', ws, req));
    } else {
      refuse(socket, '404 Not Found');
    }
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

          // One conversation with the voice agent per patient.
          activeSessions.get(sessionKey('BROWSER', identity.patientId))?.close('replaced_by_new_session');

          session = new VoiceSession(
            new BrowserTransport(ws),
            identity,
            { ipAddress, userAgent },
            onSessionClosed
          );
          track(session);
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

  // A phone call, carried by Twilio. Its first real message ("start") holds the one-time token
  // that was put into the call when CareLoop dialled, which says whose call this is.
  phoneWss.on('connection', (ws: WebSocket) => {
    let session: VoiceSession | null = null;
    const startTimer = setTimeout(() => {
      if (!session) ws.close(1008, 'No start message');
    }, PHONE_START_TIMEOUT_MS);

    ws.on('message', (data) => {
      let msg: {
        event?: string;
        start?: { streamSid?: string; callSid?: string; customParameters?: Record<string, string> };
        media?: { payload?: string };
      };
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }

      if (msg.event === 'media') {
        if (session && msg.media?.payload) {
          session.handleClientAudio(Buffer.from(msg.media.payload, 'base64'));
        }
        return;
      }

      if (msg.event === 'start' && !session) {
        const identity = consumeVoiceTicket(msg.start?.customParameters?.token ?? '');
        const streamSid = msg.start?.streamSid;
        if (!identity || identity.channel !== 'PHONE' || !streamSid) {
          void recordAuditLog({
            action: 'VOICE_WS_AUTH_REJECTED',
            resourceType: 'VOICE_SESSION',
            userAgent: 'phone',
          });
          ws.close(1008, 'Unknown call');
          return;
        }
        clearTimeout(startTimer);
        activeSessions.get(sessionKey('PHONE', identity.patientId))?.close('replaced_by_new_session');
        session = new VoiceSession(
          new PhoneTransport(ws, streamSid),
          identity,
          { ipAddress: null, userAgent: `phone call ${msg.start?.callSid ?? ''}`.trim() },
          onSessionClosed
        );
        track(session);
        void session.start();
        return;
      }

      if (msg.event === 'stop') session?.close('caller_hung_up');
    });

    ws.on('close', () => {
      clearTimeout(startTimer);
      session?.close('caller_hung_up');
    });

    ws.on('error', (err) => {
      logger.warn('Phone call WebSocket error', {
        message: err instanceof Error ? err.message : 'Unknown error',
      });
      clearTimeout(startTimer);
      session?.close('socket_error');
    });
  });

  logger.info('Voice WebSocket gateway attached', {
    path: VOICE_WS_PATH,
    phoneCalls: env.phone.ready ? PHONE_WS_PATH : 'off',
  });
}

export async function closeVoiceGateway(): Promise<void> {
  for (const session of activeSessions.values()) {
    session.close('server_shutdown');
  }
  activeSessions.clear();

  for (const socketServer of [wss, phoneWss]) {
    if (socketServer) await new Promise<void>((resolve) => socketServer.close(() => resolve()));
  }
  wss = null;
  phoneWss = null;
}
