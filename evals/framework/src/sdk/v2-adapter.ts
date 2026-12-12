/**
 * Adapter from OpenCode V2 session messages to the evaluator framework's
 * V1-shaped Message/Part model.
 *
 * The evaluators intentionally keep a small, stable internal model. V2 returns
 * flat message unions with assistant `content` parts and user `text`, so this
 * adapter is the single place that translates those shapes.
 */

import type { Message, MessageWithParts, Part } from '../types/index.js';

/**
 * V2 merged several V1 tools. Evaluators and YAML suites still speak the V1
 * vocabulary, so normalize V2 names at the adapter boundary.
 */
export function normalizeToolName(name: string): string {
  switch (name) {
    case 'shell':
      return 'bash';
    case 'subagent':
      return 'task';
    case 'edit':
    case 'patch':
      return 'write';
    default:
      return name;
  }
}

/**
 * V2 file tools use `path`; the evaluator framework historically reads
 * `filePath`. Subagent selection uses `agent`; delegation checks use
 * `subagent_type`.
 */
export function normalizeToolInput(toolName: string, input: unknown): unknown {
  if (!input || typeof input !== 'object') return input;

  const value = { ...(input as Record<string, unknown>) };
  if (typeof value.path === 'string' && value.filePath === undefined) {
    value.filePath = value.path;
  }
  if (toolName === 'task' && typeof value.agent === 'string' && value.subagent_type === undefined) {
    value.subagent_type = value.agent;
  }
  return value;
}

type RawPart = {
  type?: string;
  id?: string;
  name?: string;
  text?: string;
  state?: Record<string, unknown>;
  time?: { created?: number; completed?: number };
  [key: string]: unknown;
};

type RawMessage = {
  id?: string;
  type?: string;
  text?: string;
  content?: RawPart[];
  agent?: string;
  model?: { id?: string; providerID?: string };
  tokens?: unknown;
  cost?: unknown;
  time?: { created?: number; completed?: number };
  error?: unknown;
  finish?: string;
  [key: string]: unknown;
};

function toPart(raw: RawPart, messageID: string, sessionID: string): Part | null {
  if (!raw || typeof raw !== 'object' || !raw.type) return null;

  const base = {
    id: typeof raw.id === 'string' ? raw.id : `${messageID}-${raw.type}`,
    messageID,
    sessionID,
    time: raw.time,
  };

  if (raw.type === 'text') {
    return { ...base, type: 'text', text: typeof raw.text === 'string' ? raw.text : '' } as Part;
  }

  if (raw.type === 'reasoning') {
    return { ...base, type: 'reasoning', text: typeof raw.text === 'string' ? raw.text : '' } as Part;
  }

  if (raw.type === 'tool') {
    const state = raw.state ?? {};
    const status = typeof state.status === 'string' ? state.status : 'pending';
    return {
      ...base,
      type: 'tool',
      tool: normalizeToolName(typeof raw.name === 'string' ? raw.name : 'unknown'),
      input: normalizeToolInput(normalizeToolName(typeof raw.name === 'string' ? raw.name : 'unknown'), state.input),
      output: state.content ?? state.output,
      status:
        status === 'completed'
          ? 'completed'
          : status === 'error'
            ? 'error'
            : status === 'running'
              ? 'running'
              : 'pending',
      error: state.error,
    } as Part;
  }

  return { ...base, type: raw.type as Part['type'] } as Part;
}

function toMessage(raw: RawMessage, sessionID: string): MessageWithParts | null {
  if (!raw || typeof raw !== 'object') return null;

  const id = typeof raw.id === 'string' ? raw.id : '';
  if (!id) return null;

  if (raw.type === 'user') {
    const info: Message = {
      id,
      role: 'user',
      sessionID,
      time: { created: raw.time?.created ?? Date.now() },
    };
    const part: Part = {
      id: `${id}-text`,
      messageID: id,
      sessionID,
      type: 'text',
      text: typeof raw.text === 'string' ? raw.text : '',
      time: { created: raw.time?.created ?? Date.now() },
    };
    return { info, parts: [part] };
  }

  if (raw.type === 'assistant') {
    const info: Message = {
      id,
      role: 'assistant',
      sessionID,
      mode: raw.agent,
      modelID: raw.model?.id,
      providerID: raw.model?.providerID,
      tokens: raw.tokens as Message['tokens'],
      cost: typeof raw.cost === 'number' ? raw.cost : undefined,
      time: {
        created: raw.time?.created ?? Date.now(),
        completed: raw.time?.completed,
      },
      error: raw.error,
    };

    const parts = (Array.isArray(raw.content) ? raw.content : [])
      .map((part) => toPart(part, id, sessionID))
      .filter((part): part is Part => part !== null);

    // The completion loop reads `msg.finish` from the info object.
    (info as Message & { finish?: string }).finish = raw.finish;

    return { info, parts };
  }

  return null;
}

export function toFrameworkMessage(raw: unknown, sessionID: string): MessageWithParts | null {
  return toMessage(raw as RawMessage, sessionID);
}

export function toFrameworkMessages(raw: unknown, sessionID: string): MessageWithParts[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((message) => toFrameworkMessage(message, sessionID))
    .filter((message): message is MessageWithParts => message !== null);
}
