import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/** 1x1 PNG. */
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

/** Local stand-in for Facebook's login pages and Graph API. */
export async function startFakeFacebook() {
  let deny = false;
  let home: string | { redirect: string } | null = null;
  /** Bodies of the posts that were published. */
  const published: string[] = [];
  /** Graph error code for page checks; 0 means the page is fine. */
  let pageError = 0;
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', `http://${request.headers.host}`);
    const html = (body: string, headers = {}) =>
      response.writeHead(200, { 'Content-Type': 'text/html', ...headers }).end(body);
    const json = (body: unknown) =>
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    const redirect = (to: string, headers = {}) =>
      response.writeHead(302, { Location: to, ...headers }).end();
    const cookie = { 'Set-Cookie': 'c_user=1000; Max-Age=86400; Path=/' };

    const path = url.pathname.replace(/^\/v\d+\.\d/, '');
    // A page that only members can see.
    if (path === '/groups/9/') return redirect('/login');
    if (path === '/groups/2/' && typeof home === 'string') {
      return html(home.replaceAll('Bài số', 'Tin số'), cookie);
    }
    if ((path === '/' || path === '/groups/1/') && home !== null) {
      return typeof home === 'string' ? html(home, cookie) : redirect(home.redirect, cookie);
    }
    if (path === '/login') {
      return html(`<h1>Fake login</h1><a href="/do-login">Log in</a>
        <a href="/do-checkpoint">Need check</a><a href="/other" target="_blank">New tab</a>`);
    }
    if (path === '/do-login') return redirect('/home', cookie);
    if (path === '/do-checkpoint') return redirect('/checkpoint/1', cookie);
    if (path === '/checkpoint/1') return html('<a href="/home">Continue</a>');
    if (path === '/dialog/oauth') {
      const target = new URL(url.searchParams.get('redirect_uri') ?? '');
      if (deny) target.searchParams.set('error', 'access_denied');
      else target.searchParams.set('code', 'code-1');
      target.searchParams.set('state', url.searchParams.get('state') ?? '');
      return redirect(target.href);
    }
    if (path === '/oauth/access_token') return json({ access_token: 'user-token' });
    if (path === '/me/permissions') {
      const names = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'];
      return json({ data: names.map((permission) => ({ permission, status: 'granted' })) });
    }
    if (path === '/me/accounts') {
      const picture = { data: { url: `${url.origin}/avatar.png` } };
      const page = (id: string, name: string) => ({ id, name, access_token: `t-${id}`, picture });
      if (url.searchParams.get('fields')?.includes('instagram')) {
        const linked = { id: '178', username: 'quan.ca.phe' };
        return json({
          data: [{ ...page('1', 'Quán Cà Phê'), instagram_business_account: linked }],
        });
      }
      return json({ data: [page('1', 'Quán Cà Phê'), page('2', 'Tiệm Bánh')] });
    }
    if (path === '/avatar.png') {
      return response.writeHead(200, { 'Content-Type': 'image/png' }).end(PIXEL);
    }
    // Threads, which has its own login.
    if (path === '/threads/authorize') {
      const target = new URL(url.searchParams.get('redirect_uri') ?? '');
      target.searchParams.set('code', 'code-2');
      target.searchParams.set('state', url.searchParams.get('state') ?? '');
      return redirect(`${target.href}#_`);
    }
    if (path === '/access_token') return json({ access_token: 'threads-token', expires_in: 5e6 });
    if (path === '/me') return json({ id: '900', username: 'quan.threads' });
    // Containers of Instagram and Threads, and the page that keeps their files.
    if (/^\/(178|900)\/\w+_limit$/.test(path)) return json({ data: [] });
    if (request.method === 'POST' && /^\/(178|900|me)\//.test(path)) {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        if (!path.startsWith('/me/')) published.push(path + Buffer.concat(chunks).toString());
        json({ id: '555' });
      });
      return;
    }
    if (path === '/555') {
      const images = [{ source: 'https://cdn.test/photo.jpg' }];
      const permalink = 'https://example.com/post';
      return json({ id: '555', status: 'FINISHED', status_code: 'FINISHED', images, permalink });
    }
    if (request.method === 'POST' && path === '/1/feed') {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        published.push(Buffer.concat(chunks).toString());
        json({ id: '1_100' });
      });
      return;
    }
    if (path === '/1_100') return json({ permalink_url: 'https://www.facebook.com/1/posts/100' });
    if (/^\/\d+$/.test(path)) {
      if (pageError === 0) return json({ id: path.slice(1) });
      response.statusCode = 400;
      return response.end(JSON.stringify({ error: { message: 'x', code: pageError } }));
    }
    return html(`<h1>${path}</h1>`);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    env: {
      SMM_TEST_NO_AUTO_CHECK: '1',
      SMM_TEST_FACEBOOK: JSON.stringify({
        graphBase: base,
        dialogBase: base,
        redirectUrl: `${base}/done`,
        loginUrl: `${base}/login`,
        cookieDomain: '127.0.0.1',
      }),
      SMM_TEST_THREADS: JSON.stringify({
        apiBase: base,
        authorizeUrl: `${base}/threads/authorize`,
      }),
    },
    published,
    /** Start page of personal profiles, or where it redirects to. */
    setHome: (page: string | { redirect: string }) => (home = page),
    denyLogin: () => (deny = true),
    failPages: (code: number) => (pageError = code),
    stop: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
