import { OpenCode } from '@opencode/client';
import type { SessionInfo as V2SessionInfo } from '@opencode/client';
import { toFrameworkMessages } from './v2-adapter.js';
import type { MessageWithParts } from '../types/index.js';

export interface ClientConfig {
  baseUrl: string;
  /** V2 server password. The HTTP API uses Basic auth with username "opencode". */
  password?: string;
  timeout?: number;
}

/**
 * Configuration for creating a new session
 */
export interface SessionConfig {
  /** Session title */
  title?: string;
  /** Agent to select when the session is created */
  agent?: string;
  /** Model to select when the session is created */
  model?: {
    providerID: string;
    modelID: string;
    variant?: string;
  };
}

/**
 * Configuration for sending a prompt to a session
 */
export interface PromptConfig {
  /** The prompt text to send */
  text: string;
  /** Agent to use for this prompt (e.g., 'OpenAgent', 'OpenCoder') */
  agent?: string;
  /** Model to use for this prompt */
  model?: {
    providerID: string;
    modelID: string;
    variant?: string;
  };
  /** Working directory for the agent. V2 resolves location on the server. */
  directory?: string;
  /** Files to attach to the prompt */
  files?: string[];
  /** Not supported by the V2 prompt API. Kept for source compatibility. */
  noReply?: boolean;
}

/**
 * @deprecated Use PromptConfig instead
 */
export interface PromptOptions extends PromptConfig {}

export interface SessionInfo {
  id: string;
  title?: string;
  messages: MessageWithParts[];
}

function authHeaders(password?: string): Record<string, string> | undefined {
  if (!password) return undefined;
  const token = Buffer.from(`opencode:${password}`, 'utf8').toString('base64');
  return { authorization: `Basic ${token}` };
}

export class ClientManager {
  private client: ReturnType<typeof OpenCode.make>;

  constructor(config: ClientConfig) {
    this.client = OpenCode.make({
      baseUrl: config.baseUrl,
      headers: authHeaders(config.password || process.env.OPENCODE_PASSWORD),
    });
  }

  /**
   * Create a new session.
   *
   * V2 returns SessionInfo directly, unlike V1's `{ data }` wrapper.
   */
  async createSession(config: SessionConfig = {}): Promise<V2SessionInfo> {
    try {
      return await this.client.session.create({
        title: config.title || `Eval Session ${new Date().toISOString()}`,
        agent: config.agent,
        model: config.model
          ? {
              id: config.model.modelID,
              providerID: config.model.providerID,
              variant: config.model.variant,
            }
          : undefined,
      });
    } catch (error) {
      console.error('[ClientManager] Session creation error:', error);
      throw new Error(`Failed to create session: ${(error as Error).message}`);
    }
  }

  /**
   * Select the agent/model and admit a user prompt.
   *
   * V2 does not accept agent/model on `session.prompt`; it stores those on the
   * session. `prompt` returns the admitted inbox item immediately, not the
   * completed assistant message.
   */
  async sendPrompt(sessionId: string, config: PromptConfig): Promise<void> {
    if (config.agent) {
      await this.client.session.switchAgent({
        sessionID: sessionId,
        agent: config.agent,
      });
    }

    if (config.model) {
      await this.client.session.switchModel({
        sessionID: sessionId,
        model: {
          id: config.model.modelID,
          providerID: config.model.providerID,
          variant: config.model.variant,
        },
      });
    }

    if (config.files && config.files.length > 0) {
      console.warn('[ClientManager] File attachments are passed as raw URIs in V2');
    }

    await this.client.session.prompt({
      sessionID: sessionId,
      text: config.text,
      files: config.files?.map((uri) => ({ uri })),
    });
  }

  /**
   * Get session details including all messages.
   */
  async getSession(sessionId: string): Promise<SessionInfo> {
    const [session, rawMessages] = await Promise.all([
      this.client.session.get({ sessionID: sessionId }),
      this.client.session.context({ sessionID: sessionId }),
    ]);

    return {
      id: session.id,
      title: session.title,
      messages: toFrameworkMessages(rawMessages, sessionId),
    };
  }

  /**
   * List all sessions.
   */
  async listSessions(): Promise<V2SessionInfo[]> {
    const response = await this.client.session.list();
    return response.data ?? [];
  }

  /**
   * Delete a session.
   */
  async deleteSession(sessionId: string): Promise<boolean> {
    await this.client.session.remove({ sessionID: sessionId });
    return true;
  }

  /**
   * Interrupt a running session.
   */
  async abortSession(sessionId: string): Promise<boolean> {
    const result = await this.client.session.interrupt({ sessionID: sessionId });
    return result.interrupted;
  }

  /**
   * Send a command to a session.
   */
  async sendCommand(sessionId: string, command: string): Promise<void> {
    await this.client.session.command({
      sessionID: sessionId,
      name: command,
      text: '',
    });
  }

  /**
   * Respond to a permission request.
   */
  async respondToPermission(
    sessionId: string,
    permissionId: string,
    approved: boolean
  ): Promise<boolean> {
    await this.client.permission.reply({
      sessionID: sessionId,
      requestID: permissionId,
      decision: approved ? 'once' : 'reject',
    });
    return true;
  }

  /**
   * Get the underlying V2 client for advanced usage.
   */
  getClient(): ReturnType<typeof OpenCode.make> {
    return this.client;
  }
}
