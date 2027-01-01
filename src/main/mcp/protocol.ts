import { INSTRUCTIONS, TOOLS } from './definitions';

export interface ToolAnswer {
  text: string;
  isError: boolean;
}

export type CallTool = (name: string, args: unknown) => Promise<ToolAnswer>;

const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

/** Answers one message of the Model Context Protocol. Null: it needs no answer. */
export async function answerMessage(
  line: string,
  version: string,
  callTool: CallTool,
): Promise<string | null> {
  let message: unknown;
  try {
    message = JSON.parse(line);
  } catch {
    return failure(null, -32700, 'Not JSON');
  }
  if (typeof message !== 'object' || message === null || Array.isArray(message)) {
    return failure(null, -32600, 'Not a request');
  }
  const { id, method, params } = message as Record<string, unknown>;
  // Notifications, and answers to requests that this server never sends.
  if (id === undefined || id === null || typeof method !== 'string') return null;
  const values = (typeof params === 'object' && params !== null ? params : {}) as Record<
    string,
    unknown
  >;
  switch (method) {
    case 'initialize': {
      const asked = values['protocolVersion'];
      return success(id, {
        protocolVersion: VERSIONS.find((known) => known === asked) ?? VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'social-media-manager', title: 'Social Media Manager', version },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return success(id, {});
    case 'tools/list':
      return success(id, { tools: TOOLS });
    case 'tools/call': {
      const { name, arguments: args = {} } = values;
      if (typeof name !== 'string' || TOOLS.every((tool) => tool.name !== name)) {
        return failure(id, -32602, 'Unknown tool');
      }
      const { text, isError } = await callTool(name, args);
      return success(id, { content: [{ type: 'text', text }], isError });
    }
    default:
      return failure(id, -32601, 'Method not found');
  }
}

const success = (id: unknown, result: unknown): string =>
  JSON.stringify({ jsonrpc: '2.0', id, result });
const failure = (id: unknown, code: number, message: string): string =>
  JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } });
