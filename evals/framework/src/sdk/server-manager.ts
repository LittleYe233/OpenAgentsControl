import { spawn, ChildProcess } from 'child_process';
import { randomBytes } from 'crypto';

export interface ServerConfig {
  /** OpenCode binary to run. Defaults to OPENCODE_BIN or "opencode". */
  bin?: string;
  port?: number;
  hostname?: string;
  printLogs?: boolean;
  logLevel?: 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';
  timeout?: number; // ms to wait for server to start
  cwd?: string; // Working directory for the server (important for agent detection)
  debug?: boolean; // Enable debug output
  agent?: string; // Kept for source compatibility; V2 sessions select agents explicitly
}

/**
 * Start and stop an OpenCode V2 server for evaluation runs.
 *
 * The V2 server always uses HTTP Basic auth (`opencode:<password>`). We set
 * OPENCODE_PASSWORD for the child so the same password can be supplied to the
 * client and event stream without scraping generated credentials.
 */
export class ServerManager {
  private process: ChildProcess | null = null;
  private port: number;
  private hostname: string;
  private isRunning: boolean = false;
  private readonly password: string;
  private readonly bin: string;

  constructor(private config: ServerConfig = {}) {
    this.port = config.port || 0;
    this.hostname = config.hostname || '127.0.0.1';
    this.password = process.env.OPENCODE_PASSWORD || randomBytes(32).toString('base64url');
    // Keep client/event-stream helpers able to discover the same password.
    process.env.OPENCODE_PASSWORD = this.password;
    this.bin = config.bin || process.env.OPENCODE_BIN || 'opencode';
  }

  async start(): Promise<{ url: string; port: number; password: string }> {
    if (this.isRunning) {
      throw new Error('Server is already running');
    }
    return this.startManual();
  }

  private async startManual(): Promise<{ url: string; port: number; password: string }> {
    return new Promise((resolve, reject) => {
      const args = ['serve'];

      if (this.port !== 0) {
        args.push('--port', this.port.toString());
      }
      if (this.hostname) {
        args.push('--hostname', this.hostname);
      }
      if (this.config.printLogs) {
        args.push('--print-logs');
      }
      if (this.config.logLevel) {
        args.push('--log-level', this.config.logLevel.toLowerCase());
      }

      this.process = spawn(this.bin, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        cwd: this.config.cwd || process.cwd(),
        env: {
          ...process.env,
          OPENCODE_PASSWORD: this.password,
        },
      });

      let stderr = '';
      let stdout = '';
      let resolved = false;

      const timeout = setTimeout(() => {
        if (!resolved) {
          resolved = true;
          void this.stop();
          reject(new Error(`Server failed to start within ${this.config.timeout || 15000}ms`));
        }
      }, this.config.timeout || 15000);

      const handleOutput = (data: Buffer, stream: 'stdout' | 'stderr') => {
        const chunk = data.toString();
        if (stream === 'stdout') stdout += chunk;
        else stderr += chunk;

        if (this.config.debug) {
          console.log(`[Server ${stream.toUpperCase()}]:`, chunk.trim());
        }

        const match = `${stdout}\n${stderr}`.match(/server listening on (http:\/\/[^\s]+)/);
        if (match && !resolved) {
          resolved = true;
          clearTimeout(timeout);

          const url = match[1];
          const portMatch = url.match(/:(\d+)$/);
          this.port = portMatch ? parseInt(portMatch[1]) : this.port;
          this.isRunning = true;

          resolve({ url, port: this.port, password: this.password });
        }
      };

      this.process.stdout?.on('data', (data: Buffer) => handleOutput(data, 'stdout'));
      this.process.stderr?.on('data', (data: Buffer) => handleOutput(data, 'stderr'));

      this.process.on('error', (error) => {
        if (!resolved) {
          resolved = true;
          clearTimeout(timeout);
          reject(new Error(`Failed to start server: ${error.message}`));
        }
      });

      this.process.on('exit', (code) => {
        this.isRunning = false;
        if (!resolved && code !== 0) {
          resolved = true;
          clearTimeout(timeout);
          reject(new Error(`Server exited with code ${code}\nstderr: ${stderr}`));
        }
      });
    });
  }

  async stop(): Promise<void> {
    if (!this.process) {
      return;
    }

    return new Promise((resolve) => {
      const proc = this.process;
      if (!proc) {
        resolve();
        return;
      }

      proc.on('exit', () => {
        this.isRunning = false;
        this.process = null;
        resolve();
      });

      proc.kill('SIGTERM');

      setTimeout(() => {
        if (this.process) {
          this.process.kill('SIGKILL');
        }
      }, 3000);
    });
  }

  getUrl(): string | null {
    if (!this.isRunning) {
      return null;
    }
    return `http://${this.hostname}:${this.port}`;
  }

  getPassword(): string {
    return this.password;
  }

  running(): boolean {
    return this.isRunning;
  }

  getPort(): number | null {
    return this.isRunning ? this.port : null;
  }
}
