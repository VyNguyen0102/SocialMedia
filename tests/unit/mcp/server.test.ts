import { mkdtempSync, readFileSync, rmSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { answerMessage } from '../../../src/main/mcp/protocol';
import { createMcpServer } from '../../../src/main/mcp/server';

let userData = '';
beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'smm-mcp-'));
});
afterEach(() => rmSync(userData, { recursive: true, force: true }));

it('only lets in programs that know the token, and only while it is on', async () => {
  const server = createMcpServer({
    ...{ userData, onChanged: () => undefined, logError: () => undefined },
    callTool: (name) => Promise.resolve({ text: name, isError: false }),
  });
  await server.setEnabled(true);
  const file = join(userData, 'mcp.json');
  const { port, token } = JSON.parse(readFileSync(file, 'utf8')) as { port: number; token: string };
  if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
  const send = (headers: Record<string, string>, body = '{"name":"a"}') =>
    fetch(`http://127.0.0.1:${String(port)}/call`, { method: 'POST', headers, body });
  const Authorization = `Bearer ${token}`;
  expect((await send({})).status).toBe(401);
  expect((await send({ Authorization: 'Bearer x' })).status).toBe(401);
  expect((await send({ Authorization, Origin: 'https://example.com' })).status).toBe(401);
  expect((await send({ Authorization }, 'x')).status).toBe(400);
  expect(server.state().lastCall).toBeNull();
  expect(await (await send({ Authorization })).json()).toEqual({ text: 'a', isError: false });
  expect(server.state().lastCall?.tool).toBe('a');

  await server.setEnabled(false);
  expect(existsSync(file)).toBe(false);
  await expect(send({ Authorization })).rejects.toThrow();
});

it('speaks the protocol', async () => {
  const ask = async (message: unknown) => {
    const line = typeof message === 'string' ? message : JSON.stringify(message);
    const answer = await answerMessage(line, '1.0.0', () =>
      Promise.resolve({ text: 'ok', isError: false }),
    );
    return answer === null ? null : (JSON.parse(answer) as unknown);
  };
  const request = (method: string, params?: object) => ({ jsonrpc: '2.0', id: 0, method, params });
  expect(await ask(request('initialize', { protocolVersion: '2025-03-26' }))).toMatchObject({
    ...{ id: 0, result: { protocolVersion: '2025-03-26', serverInfo: { version: '1.0.0' } } },
  });
  expect(await ask({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
  expect(await ask(request('tools/call', { name: 'list_accounts' }))).toMatchObject({
    result: { content: [{ type: 'text', text: 'ok' }], isError: false },
  });
  expect(await ask(request('tools/call', { name: 'x' }))).toMatchObject({
    error: { code: -32602 },
  });
  expect(await ask(request('x'))).toMatchObject({ error: { code: -32601 } });
  expect(await ask('{')).toMatchObject({ error: { code: -32700 } });
});
