import { randomBytes, timingSafeEqual } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { McpInfo } from '../../shared/mcp/types';
import { CONNECTION_FILE, type Connection } from './connection';
import type { CallTool } from './protocol';

export interface McpServerDeps {
  userData: string;
  callTool: CallTool;
  onChanged: () => void;
  logError: (message: string) => void;
}

export interface McpServer {
  /** Opens or closes the connection. */
  setEnabled(enabled: boolean): Promise<void>;
  state(): Pick<McpInfo, 'error' | 'lastCall'>;
  /** Closes it at once, when the app quits. */
  stop(): void;
}

const BODY_MAX = 5 * 1024 * 1024;

/** Takes tool calls from the bridge. Only programs of this computer that know the token get in. */
export function createMcpServer(deps: McpServerDeps): McpServer {
  const { userData, callTool, onChanged, logError } = deps;
  const file = join(userData, CONNECTION_FILE);
  let server: Server | null = null;
  let error: string | null = null;
  let lastCall: McpInfo['lastCall'] = null;

  const handle = async (
    token: string,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> => {
    const refuse = (status: number): void => void response.writeHead(status).end();
    const expected = Buffer.from(`Bearer ${token}`);
    const given = Buffer.from(request.headers.authorization ?? '');
    // Web pages send an origin; the bridge does not.
    const isBridge =
      request.headers.origin === undefined &&
      given.length === expected.length &&
      timingSafeEqual(given, expected);
    if (!isBridge) return refuse(401);
    if (request.method !== 'POST' || request.url !== '/call') return refuse(404);
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > BODY_MAX) return refuse(413);
      chunks.push(chunk);
    }
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
    const { name, args } = body;
    if (typeof name !== 'string') return refuse(400);
    const answer = await callTool(name, args);
    lastCall = { tool: name, at: new Date().toISOString() };
    onChanged();
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(answer));
  };

  const stop = (): void => {
    if (!server) return;
    server.close();
    server.closeAllConnections();
    server = null;
    rmSync(file, { force: true });
  };

  return {
    async setEnabled(enabled) {
      if (!enabled) {
        stop();
        error = null;
        return onChanged();
      }
      if (server) return;
      const token = randomBytes(32).toString('hex');
      const next = createServer((request, response) => {
        handle(token, request, response).catch((err: unknown) => {
          logError(`MCP call failed: ${String(err)}`);
          if (!response.headersSent) response.writeHead(400);
          response.end();
        });
      });
      server = next;
      try {
        await new Promise<void>((resolve, reject) => {
          next.once('error', reject);
          next.listen(0, '127.0.0.1', resolve);
        });
        // Switched off meanwhile.
        if (server !== next) return;
        const connection: Connection = { port: (next.address() as AddressInfo).port, token };
        // The mode only counts for a new file.
        rmSync(file, { force: true });
        writeFileSync(file, JSON.stringify(connection), { mode: 0o600 });
        error = null;
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
        logError(`Could not open the MCP connection: ${error}`);
        if (server === next) stop();
      }
      onChanged();
    },
    state: () => ({ error, lastCall }),
    stop,
  };
}
