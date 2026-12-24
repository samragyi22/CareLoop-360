export type VoiceProvider = 'Deepgram' | 'Groq';

const KEY_NAMES: Record<VoiceProvider, string> = {
  Deepgram: 'DEEPGRAM_API_KEY',
  Groq: 'GROQ_API_KEY',
};

// A provider failure with a message that is safe and useful to show in the voice card.
export class VoiceProviderError extends Error {
  constructor(
    public readonly provider: VoiceProvider,
    public readonly status: number | null,
    detail: string
  ) {
    super(`${provider} error${status ? ` (${status})` : ''}: ${detail}`);
    Object.setPrototypeOf(this, new.target.prototype);
  }

  get userMessage(): string {
    const { provider, status } = this;
    if (status === 401 || status === 403) {
      return `${provider} rejected the server's API key. Check ${KEY_NAMES[provider]} in backend/api/.env and restart the backend.`;
    }
    if (status === 402) {
      return `The server's ${provider} account is out of credit.`;
    }
    if (status === 429) {
      return `${provider} is rate limiting requests right now. Please wait a moment and try again.`;
    }
    if (status === 400 || status === 404) {
      return `${provider} did not accept the configured voice settings. Check the model names in backend/api/.env.`;
    }
    return `Unable to reach ${provider} right now. Please try again.`;
  }
}

// `ws` reports a rejected upgrade only as text: "Unexpected server response: 401".
export function toDeepgramError(err: unknown): VoiceProviderError {
  const message = err instanceof Error ? err.message : 'connection failed';
  const match = /Unexpected server response: (\d{3})/.exec(message);
  return new VoiceProviderError('Deepgram', match ? Number(match[1]) : null, message);
}
