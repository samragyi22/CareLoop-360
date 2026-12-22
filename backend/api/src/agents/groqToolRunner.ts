import { env } from '../config/env';
import type { AgentContext, ToolResult } from './types';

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

const MAX_TOOL_ITERATIONS = 4;

export async function callGroqChat(params: {
  messages: GroqMessage[];
  tools?: GroqToolDefinition[];
  signal: AbortSignal;
  temperature?: number;
  maxTokens?: number;
}): Promise<GroqMessage> {
  if (!env.GROQ_API_KEY) {
    throw new Error('GROQ_API_KEY is not configured');
  }

  const body: Record<string, unknown> = {
    model: env.GROQ_MODEL,
    messages: params.messages,
    temperature: params.temperature ?? 0.25,
    max_completion_tokens: params.maxTokens ?? 700,
  };
  if (env.GROQ_MODEL.toLowerCase().startsWith('openai/gpt-oss')) {
    body.reasoning_effort = 'low';
  }
  if (params.tools && params.tools.length > 0) {
    body.tools = params.tools;
    body.tool_choice = 'auto';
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

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Groq API error (${response.status}): ${errText.slice(0, 200)}`);
  }

  const json = (await response.json()) as {
    choices?: Array<{ message?: GroqMessage }>;
  };
  const message = json.choices?.[0]?.message;
  if (!message) {
    throw new Error('Groq API returned an empty choice');
  }
  return message;
}

export async function runGroqToolLoop(params: {
  systemPrompt: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  tools: GroqToolDefinition[];
  executeTool: (name: string, rawArgs: unknown, ctx: AgentContext) => Promise<ToolResult>;
  ctx: AgentContext;
  signal: AbortSignal;
}): Promise<string> {
  const messages: GroqMessage[] = [
    { role: 'system', content: params.systemPrompt },
    ...params.history.map((m) => ({ role: m.role, content: m.content })),
  ];

  for (let step = 0; step < MAX_TOOL_ITERATIONS; step++) {
    if (params.signal.aborted) {
      throw new Error('ABORTED');
    }

    const assistantMsg = await callGroqChat({
      messages,
      tools: params.tools,
      signal: params.signal,
      temperature: 0.25,
      maxTokens: 700,
    });

    const toolCalls = assistantMsg.tool_calls;
    if (!toolCalls || toolCalls.length === 0) {
      return (assistantMsg.content ?? '').trim();
    }

    messages.push({
      role: 'assistant',
      content: assistantMsg.content ?? null,
      tool_calls: toolCalls,
    });

    for (const tc of toolCalls) {
      if (params.signal.aborted) {
        throw new Error('ABORTED');
      }
      let parsedArgs: unknown = {};
      try {
        parsedArgs = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
      } catch {
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify({
            ok: false,
            errorCode: 'INVALID_JSON_ARGUMENTS',
            message: 'Tool arguments must be valid JSON.',
          }),
        });
        continue;
      }

      const result = await params.executeTool(tc.function.name, parsedArgs, params.ctx);
      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: JSON.stringify(result),
      });
    }
  }

  // One final concise spoken response without tools if step cap was reached.
  const finalMsg = await callGroqChat({
    messages: [
      ...messages,
      {
        role: 'system',
        content:
          'Provide a concise, honest spoken summary based ONLY on the tool results above. Do not invent any data.',
      },
    ],
    signal: params.signal,
    temperature: 0.2,
    maxTokens: 250,
  });
  return (finalMsg.content ?? '').trim();
}
