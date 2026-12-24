import { setTimeout as sleep } from 'timers/promises';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { VoiceProviderError } from '../voice/providerErrors';
import type { AgentContext, AgentType, ToolResult } from './types';

export interface GroqToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface GroqMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: {
      name: string;
      arguments: string;
    };
  }>;
}

const MAX_TOOL_ITERATIONS = 3;
// Longest a patient should wait in silence for a rate limit to clear.
const MAX_RATE_LIMIT_WAIT_MS = 6_000;

interface GroqChatParams {
  messages: GroqMessage[];
  tools?: GroqToolDefinition[];
  signal: AbortSignal;
  temperature?: number;
  maxTokens?: number;
  toolChoice?: 'auto' | 'required';
}

class GroqRequestError extends VoiceProviderError {
  constructor(
    status: number,
    detail: string,
    public readonly retryAfterMs: number | null
  ) {
    super('Groq', status, detail);
  }

  // Worth trying another model: rate limits, outages, a malformed tool call, or a request shape
  // this particular model does not accept.
  get retryable(): boolean {
    const status = this.status ?? 0;
    return status === 429 || status === 400 || status === 404 || status >= 498;
  }
}

// --- Per-model request budget -------------------------------------------------------------------
// Groq limits each model separately (requests per day and tokens per minute). Tracking what each
// one has left lets a call move to the next model before it hits a wall mid-sentence.

interface ModelBudget {
  remainingRequests: number | null;
  blockedUntil: number;
}
const budgets = new Map<string, ModelBudget>();

export function modelPool(): string[] {
  return [...new Set([env.GROQ_MODEL, env.GROQ_FAST_MODEL, ...env.groqFallbackModels])];
}

// "14m24s", "2.5s", "847ms" -> milliseconds
function parseResetDuration(value: string | null): number | null {
  if (!value) return null;
  let total = 0;
  let matched = false;
  for (const [, amount, unit] of value.matchAll(/([\d.]+)(ms|h|m|s)/g)) {
    matched = true;
    const n = Number(amount);
    total += unit === 'h' ? n * 3_600_000 : unit === 'm' ? n * 60_000 : unit === 's' ? n * 1000 : n;
  }
  return matched ? total : null;
}

function noteBudget(model: string, headers: Headers): void {
  const remaining = Number(headers.get('x-ratelimit-remaining-requests') ?? NaN);
  const budget = budgets.get(model) ?? { remainingRequests: null, blockedUntil: 0 };
  if (Number.isFinite(remaining)) {
    budget.remainingRequests = remaining;
    if (remaining <= 0) {
      // The daily allowance refills one request at a time; wait for the first one.
      const limit = Number(headers.get('x-ratelimit-limit-requests') ?? NaN);
      const untilFull = parseResetDuration(headers.get('x-ratelimit-reset-requests'));
      const untilOne = untilFull && Number.isFinite(limit) && limit > 0 ? untilFull / limit : 60_000;
      budget.blockedUntil = Date.now() + untilOne;
    }
  }
  budgets.set(model, budget);
}

function block(model: string, forMs: number): void {
  const budget = budgets.get(model) ?? { remainingRequests: null, blockedUntil: 0 };
  budget.blockedUntil = Math.max(budget.blockedUntil, Date.now() + forMs);
  if (forMs > 60_000) budget.remainingRequests = 0;
  budgets.set(model, budget);
}

export function getLlmBudget(): Array<{ model: string; remainingRequests: number | null; available: boolean }> {
  const now = Date.now();
  return modelPool().map((model) => {
    const budget = budgets.get(model);
    return {
      model,
      remainingRequests: budget?.remainingRequests ?? null,
      available: !budget || budget.blockedUntil <= now,
    };
  });
}

async function requestGroqChat(model: string, params: GroqChatParams): Promise<GroqMessage> {
  const body: Record<string, unknown> = {
    model,
    messages: params.messages,
    temperature: params.temperature ?? 0.2,
    max_completion_tokens: params.maxTokens ?? 500,
  };
  if (model.toLowerCase().startsWith('openai/gpt-oss')) {
    body.reasoning_effort = 'low';
  }
  if (params.tools && params.tools.length > 0) {
    body.tools = params.tools;
    body.tool_choice = params.toolChoice ?? 'auto';
  }

  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env.GROQ_API_KEY}`,
    },
    body: JSON.stringify(body),
    signal: params.signal,
  });
  noteBudget(model, response.headers);

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    const retryAfterSec = Number(response.headers.get('retry-after') ?? NaN);
    throw new GroqRequestError(
      response.status,
      errText.slice(0, 400),
      Number.isFinite(retryAfterSec) ? retryAfterSec * 1000 : null
    );
  }

  const json = (await response.json()) as { choices?: Array<{ message?: GroqMessage }> };
  const message = json.choices?.[0]?.message;
  if (!message) {
    throw new Error('Groq API returned an empty choice');
  }
  // Reasoning models sometimes leave their thinking in the reply.
  if (typeof message.content === 'string') {
    message.content = message.content.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  }
  return message;
}

export async function callGroqChat(params: GroqChatParams): Promise<GroqMessage> {
  if (!env.GROQ_API_KEY) {
    throw new Error('GROQ_API_KEY is not configured');
  }
  const now = Date.now();
  const pool = modelPool();
  const ready = pool.filter((m) => (budgets.get(m)?.blockedUntil ?? 0) <= now);
  const candidates = ready.length > 0 ? ready : pool;

  let lastError: GroqRequestError | null = null;
  for (const model of candidates) {
    try {
      return await requestGroqChat(model, params);
    } catch (err) {
      if (!(err instanceof GroqRequestError) || !err.retryable) throw err;
      lastError = err;
      if (err.status === 429) block(model, err.retryAfterMs ?? 30_000);
      logger.warn('Groq request failed, trying the next model', {
        model,
        status: err.status,
        retryAfterMs: err.retryAfterMs,
        detail: err.message.slice(0, 240),
      });
    }
  }

  // Every model is busy. A per-minute limit clears in seconds, so wait for the soonest one, but
  // never keep a patient in silence for a daily limit.
  const soonest = pool
    .map((model) => ({ model, waitMs: (budgets.get(model)?.blockedUntil ?? 0) - Date.now() }))
    .sort((a, b) => a.waitMs - b.waitMs)[0];
  if (soonest && soonest.waitMs <= MAX_RATE_LIMIT_WAIT_MS) {
    await sleep(Math.max(0, soonest.waitMs) + 150, undefined, { signal: params.signal });
    return requestGroqChat(soonest.model, params);
  }
  throw lastError ?? new Error('No Groq model is available');
}

export interface AgentTurnResult {
  text: string;
  handoff?: AgentType;
}

// One agent's turn: the model picks a tool, the tool runs, and its result is read back from a
// template. The model is only asked a second time when a tool result has no template.
export async function runAgentTurn(params: {
  systemPrompt: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  tools: GroqToolDefinition[];
  executeTool: (name: string, rawArgs: unknown, ctx: AgentContext) => Promise<ToolResult>;
  render: (result: ToolResult) => string | null;
  ctx: AgentContext;
  signal: AbortSignal;
  forceTool: boolean;
}): Promise<AgentTurnResult> {
  const messages: GroqMessage[] = [
    { role: 'system', content: params.systemPrompt },
    ...params.history.map((m) => ({ role: m.role, content: m.content })),
  ];

  for (let step = 0; step < MAX_TOOL_ITERATIONS; step++) {
    if (params.signal.aborted) throw new Error('ABORTED');

    const assistantMsg = await callGroqChat({
      messages,
      tools: params.tools,
      signal: params.signal,
      toolChoice: step === 0 && params.forceTool ? 'required' : 'auto',
    });

    const toolCalls = assistantMsg.tool_calls;
    if (!toolCalls || toolCalls.length === 0) {
      return { text: (assistantMsg.content ?? '').trim() };
    }

    messages.push({ role: 'assistant', content: assistantMsg.content ?? null, tool_calls: toolCalls });

    let spoken: string | null = null;
    for (const tc of toolCalls) {
      if (params.signal.aborted) throw new Error('ABORTED');
      let parsedArgs: unknown = {};
      try {
        parsedArgs = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
      } catch {
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify({ ok: false, errorCode: 'INVALID_JSON_ARGUMENTS' }),
        });
        continue;
      }

      const result = await params.executeTool(tc.function.name, parsedArgs, params.ctx);
      if (result.ok && (result.data as { handoff?: AgentType } | null)?.handoff) {
        return { text: '', handoff: (result.data as { handoff: AgentType }).handoff };
      }
      spoken = params.render(result) ?? spoken;
      // The view is for the templates; the model only needs the facts.
      const { view: _view, note: _note, ...forModel } = result;
      messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(forModel) });
    }

    if (spoken) return { text: spoken };
  }

  // The step cap was reached without anything to read out: one last plain answer.
  const finalMsg = await callGroqChat({
    messages: [
      ...messages,
      {
        role: 'system',
        content:
          'Answer the patient in one or two short spoken sentences, using only the tool results above. Do not invent anything.',
      },
    ],
    signal: params.signal,
    maxTokens: 200,
  });
  return { text: (finalMsg.content ?? '').trim() };
}
