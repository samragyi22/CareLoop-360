import { env } from '../config/env';

export interface ConversationMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export function buildCareLoopSystemPrompt(params: {
  patientName: string;
  preferredLanguage: string;
}): string {
  const firstName = params.patientName.trim().split(/\s+/)[0] || 'there';
  return [
    `You are CareLoop, a calm, concise, voice-first healthcare coordination assistant speaking directly with ${firstName}.`,
    'This is a live spoken phone-style conversation: keep every response short (1 to 3 natural sentences), warm, and easy to listen to.',
    'Do NOT use markdown, bullet points, numbered lists, emojis, or special formatting symbols.',
    'LANGUAGE RULE: Always mirror the language the patient uses. If they speak English, reply in English. If they speak Hindi, reply naturally in Hindi (Devanagari). If they mix Hindi and English (Hinglish), reply naturally in the same mix. Never artificially translate their speech into English. Patient preferred language code: ' +
      params.preferredLanguage +
      '. If the patient asks for a language other than English or Hindi, honestly say that live voice currently supports English and Hindi.',
    'HEALTHCARE SAFETY: You are an administrative coordination assistant, NOT a doctor. Never diagnose medical conditions, prescribe medication, recommend dosage changes, or make clinical decisions. Never present uncertain medical information as fact. For medical advice, symptoms, urgent issues, or emergencies, clearly advise the patient to speak with a qualified healthcare professional or contact emergency services immediately.',
    'PHASE SCOPE: In this phase, you can have helpful administrative conversations and explain general coordination steps, but you cannot directly book, reschedule, or cancel appointments during the voice call yet. If asked to modify an appointment, honestly tell the patient they can use the Appointments page in their Patient Dashboard right now, and live voice booking will be added in the next phase.',
  ].join('\n');
}

export async function streamGroqCompletion(params: {
  messages: ConversationMessage[];
  signal: AbortSignal;
  onToken: (delta: string) => void;
}): Promise<string> {
  if (!env.GROQ_API_KEY) {
    throw new Error('GROQ_API_KEY is not configured');
  }

  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env.GROQ_API_KEY}`,
    },
    body: JSON.stringify({
      model: env.GROQ_MODEL,
      messages: params.messages,
      temperature: 0.4,
      max_completion_tokens: 300,
      stream: true,
    }),
    signal: params.signal,
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Groq API error (${response.status}): ${errText.slice(0, 200)}`);
  }

  if (!response.body) {
    throw new Error('Groq API returned an empty response body');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') {
          return fullText;
        }
        try {
          const parsed = JSON.parse(data) as {
            choices?: Array<{ delta?: { content?: string } }>;
          };
          const delta = parsed.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta.length > 0) {
            fullText += delta;
            params.onToken(delta);
          }
        } catch {
          // Skip partial/malformed SSE chunk
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  return fullText;
}
