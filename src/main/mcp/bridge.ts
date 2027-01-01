/**
 * Started by an AI app, with the app's own program running as Node. Speaks the protocol
 * over stdin and stdout, and passes tool calls on to the app if it is open.
 */
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { CONNECTION_FILE, isConnection, type Connection } from './connection';
import { answerMessage, type ToolAnswer } from './protocol';

/** The app's userData folder. */
const folder = process.argv[2] ?? '';
const { version } = JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8')) as {
  version: string;
};
const CLOSED =
  'Social Media Manager is not open, or its AI connection is switched off. Ask the user to open the app and switch it on under "Connect AI" at the bottom left.';

function readConnection(): Connection | null {
  try {
    const value: unknown = JSON.parse(readFileSync(join(folder, CONNECTION_FILE), 'utf8'));
    return isConnection(value) ? value : null;
  } catch {
    return null;
  }
}

/** The app gets a new port and token every time it opens, so they are read for every call. */
const callTool = (name: string, args: unknown): Promise<ToolAnswer> =>
  new Promise((resolve) => {
    const fail = (text: string): void => resolve({ text, isError: true });
    const connection = readConnection();
    if (!connection) return fail(CLOSED);
    const call = request(
      {
        ...{ host: '127.0.0.1', port: connection.port, method: 'POST', path: '/call' },
        headers: {
          ...{ 'Content-Type': 'application/json', Authorization: `Bearer ${connection.token}` },
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('error', () => fail(CLOSED));
        response.on('end', () => {
          if (response.statusCode !== 200) return fail(CLOSED);
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as ToolAnswer);
        });
      },
    );
    call.on('error', () => fail(CLOSED));
    call.end(JSON.stringify({ name, args }));
  });

// The AI app may be gone before the last answer.
process.stdout.on('error', () => process.exit(0));
createInterface({ input: process.stdin }).on('line', (line) => {
  if (line.trim() === '') return;
  void answerMessage(line, version, callTool).then((answer) => {
    if (answer !== null) process.stdout.write(`${answer}\n`);
  });
});
