/** In the userData folder while the connection is on. Only the user can read it. */
export const CONNECTION_FILE = 'mcp.json';

export interface Connection {
  port: number;
  token: string;
}

export function isConnection(value: unknown): value is Connection {
  const { port, token } = (value ?? {}) as Partial<Record<keyof Connection, unknown>>;
  return Number.isInteger(port) && typeof token === 'string' && token !== '';
}
