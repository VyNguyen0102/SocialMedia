import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';

export interface AiRequest {
  method: string;
  path: string;
  body: Record<string, unknown>;
}

/** Local stand-in for text (OpenAI format), image (OpenAI) and video (Replicate) providers. */
export async function startFakeAi(video?: Buffer) {
  const requests: AiRequest[] = [];
  const state = {
    /** Answer of the text model. */
    text: (_prompt: string): string => 'OK',
    prediction: { status: 'processing', logs: '40%' } as object,
    failImages: false,
  };
  const colors = ['#c33', '#3c3', '#33c', '#cc3'];
  let imageCount = 0;
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const path = request.url ?? '';
      const raw = Buffer.concat(chunks).toString();
      const body = (raw === '' ? {} : JSON.parse(raw)) as Record<string, unknown>;
      requests.push({ method: request.method ?? '', path, body });
      const json = (value: unknown, status = 200) =>
        response
          .writeHead(status, { 'Content-Type': 'application/json' })
          .end(JSON.stringify(value));
      if (path === '/v1/chat/completions') {
        const messages = body['messages'] as { content: string }[];
        const content = state.text(messages.at(-1)?.content ?? '');
        const model = body['model'];
        return json({ model, choices: [{ message: { content }, finish_reason: 'stop' }] });
      }
      if (path === '/v1/images/generations') {
        if (state.failImages) return json({ error: { message: 'Prompt refused' } }, 400);
        const makeImage = async () => {
          const background = colors[imageCount++ % colors.length] ?? '#000';
          const image = { width: 1536, height: 1024, channels: 3, background } as const;
          return { b64_json: (await sharp({ create: image }).png().toBuffer()).toString('base64') };
        };
        void Promise.all(Array.from({ length: Number(body['n']) }, makeImage)).then((data) =>
          json({ data }),
        );
        return;
      }
      if (path === '/v1/models/owner/video/predictions') return json({ id: 'p1' });
      if (path === '/v1/predictions/p1') return json(state.prediction);
      // Real providers send the browser on to their storage.
      if (path === '/result.mp4') {
        return response.writeHead(302, { Location: '/stored.mp4' }).end();
      }
      if (path === '/stored.mp4') return response.writeHead(200).end(video);
      return json({}, path === '/v1/predictions/p1/cancel' ? 200 : 404);
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    state,
    stop: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
