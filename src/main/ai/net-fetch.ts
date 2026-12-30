import { Readable } from 'node:stream';
import { net } from 'electron';
import type { AiFetch } from './http';

const NO_BODY = [204, 205, 304];

/**
 * Sends a GET request and returns a redirect as an answer, with its address in
 * the location header. net.fetch fails there: "Redirect was cancelled".
 */
function fetchOneHop(url: string, { headers, signal }: RequestInit): Promise<Response> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const request = net.request({
      ...{ url, redirect: 'manual' },
      headers: Object.fromEntries(new Headers(headers)),
    });
    let body: Readable | undefined;
    signal?.addEventListener(
      'abort',
      () => {
        const reason: unknown = signal.reason;
        const err = reason instanceof Error ? reason : new Error('Aborted');
        reject(err);
        request.abort();
        body?.destroy(err);
      },
      { once: true },
    );
    // The request ends with an error unless it is followed, which changes nothing any more.
    request.on('redirect', (status, _method, location) =>
      resolve(new Response(null, { status, headers: { location } })),
    );
    request.on('error', reject);
    request.on('response', (message) => {
      const status = message.statusCode;
      // Electron's type leaves out that it is a stream.
      body = message as unknown as Readable;
      const content = NO_BODY.includes(status) ? null : (Readable.toWeb(body) as ReadableStream);
      resolve(new Response(content, { status }));
    });
    request.end();
  });
}

/** Electron's fetch, which uses the system's proxy, with support for manual redirects. */
export const netFetch: AiFetch = (url, init) =>
  init.redirect === 'manual' ? fetchOneHop(url, init) : net.fetch(url, init);
