import crypto from 'crypto';

export interface VoiceTicketIdentity {
  userId: string;
  patientId: string;
  name: string;
  preferredLanguage: string;
  timezone: string;
}

interface StoredTicket {
  identity: VoiceTicketIdentity;
  expiresAt: number;
}

const TICKET_TTL_MS = 30_000;
const pendingTickets = new Map<string, StoredTicket>();

// Clean up expired tickets periodically so memory cannot grow unbounded.
const sweepTimer = setInterval(() => {
  const now = Date.now();
  for (const [hash, record] of pendingTickets.entries()) {
    if (record.expiresAt <= now) {
      pendingTickets.delete(hash);
    }
  }
}, 60_000);
sweepTimer.unref();

function hashTicket(rawTicket: string): string {
  return crypto.createHash('sha256').update(rawTicket).digest('hex');
}

export function issueVoiceTicket(identity: VoiceTicketIdentity): {
  ticket: string;
  expiresInMs: number;
} {
  const ticket = crypto.randomBytes(32).toString('base64url');
  pendingTickets.set(hashTicket(ticket), {
    identity,
    expiresAt: Date.now() + TICKET_TTL_MS,
  });
  return { ticket, expiresInMs: TICKET_TTL_MS };
}

export function consumeVoiceTicket(rawTicket: string): VoiceTicketIdentity | null {
  if (!rawTicket || typeof rawTicket !== 'string' || rawTicket.length > 128) {
    return null;
  }
  const key = hashTicket(rawTicket);
  const record = pendingTickets.get(key);
  if (!record) return null;
  // Single-use consumption
  pendingTickets.delete(key);
  if (record.expiresAt <= Date.now()) {
    return null;
  }
  return record.identity;
}
