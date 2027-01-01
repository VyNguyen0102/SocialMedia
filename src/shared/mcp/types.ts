/** What the user needs to connect an AI app, and what it has done. */
export interface McpInfo {
  enabled: boolean;
  /** Why the app could not open the connection, or null. */
  error: string | null;
  /** Program, arguments and environment of the bridge that an AI app starts. */
  command: string;
  args: string[];
  env: Record<string, string>;
  /** The last call since the app was opened. */
  lastCall: { tool: string; at: string } | null;
}

export const MCP_SERVER_NAME = 'social-media-manager';

/** For claude_desktop_config.json and apps with the same format. */
export function desktopConfig({ command, args, env }: McpInfo): string {
  return JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: { command, args, env } } }, null, 2);
}

/** For a terminal. */
export function claudeCodeCommand({ command, args, env }: McpInfo): string {
  const quote = (text: string): string => `"${text}"`;
  return [
    `claude mcp add ${MCP_SERVER_NAME} --scope user`,
    ...Object.entries(env).map(([name, value]) => `-e ${name}=${value}`),
    '--',
    ...[command, ...args].map(quote),
  ].join(' ');
}
