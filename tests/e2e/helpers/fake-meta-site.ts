import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

const SCRIPT = `
  const $ = (id) => document.getElementById(id);
  window.counts = { publishes: 0, nexts: 0 };
  const show = (id) => setTimeout(() => { $(id).hidden = false; }, 100);
  const files = () => {
    const input = document.querySelector('input[type=file]');
    if (!input) return;
    input.onchange = () => {
      window.names = [...input.files].map(({ name }) => name);
      const shown = $('dialog').dataset.first ? [input.files[0]] : [...input.files];
      for (const file of shown) {
        const image = document.createElement('img');
        image.src = URL.createObjectURL(file);
        image.style = 'width: 40px; height: 40px';
        $('previews').append(image);
      }
    };
  };
  const box = $('box');
  if (box) box.addEventListener('paste', (event) => {
    event.preventDefault();
    for (const line of event.clipboardData.getData('text/plain').split('\\n')) {
      const row = document.createElement('div');
      if (line === '') row.append(document.createElement('br'));
      else row.textContent = line;
      box.append(row);
    }
  });
  files();
  // Instagram has no dialog in the page until the user asks for one.
  const create = () => setTimeout(() => {
    document.body.append($('later').content.cloneNode(true));
    files();
  }, 100);
`;

const icon = (label: string) => `<svg aria-label="${label}" width="24" height="24"></svg>`;

/** Create, then a menu, then a dialog that wants the files first and has no box for the text. */
const INSTAGRAM = `<a href="#" onclick="show('menu')">${icon('New post')}</a>
  <div id="menu" hidden><a href="#" onclick="create()">${icon('Post')} Post</a></div>
  <template id="later"><div id="dialog" role="dialog" data-first="1">
    <button>Select from computer</button><input type="file" multiple style="display: none">
    <div id="previews"></div>
    <div role="button" onclick="counts.nexts++">Next</div>
    <div role="button" onclick="counts.publishes++">Share</div>
  </div></template>`;

const THREADS = `<div role="button" onclick="show('dialog')">What’s new?</div>
  <div id="dialog" role="dialog" hidden>
    <div id="box" contenteditable="true" role="textbox" style="min-height: 60px"></div>
    <input type="file" multiple style="display: none"><div id="previews"></div>
    <div role="button" onclick="counts.publishes++">Post</div>
  </div>`;

export interface MetaState {
  publishes: number;
  nexts: number;
  names: string[];
  text: string;
}

export const READ_META = `({ ...window.counts, names: window.names ?? [],
  text: document.getElementById('box')?.innerText ?? '' })`;

/** Local stand-in for the website of Instagram or Threads. Logged out, the first page is a login form. */
export async function startFakeMetaSite(platform: 'instagram' | 'threads') {
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost');
    const html = (body: string) =>
      response
        .writeHead(200, { 'Content-Type': 'text/html' })
        .end(`<!doctype html><meta charset="utf-8"><title>Fake ${platform}</title>${body}`);
    const redirect = (to: string, cookies: string[] = []) =>
      response.writeHead(302, { Location: to, 'Set-Cookie': cookies }).end();
    const cookie = (name: string, value: string) => `${name}=${value}; Max-Age=86400; Path=/`;
    const loggedIn = (request.headers.cookie ?? '').includes('sessionid=');

    if (pathname === '/do-login') {
      return redirect('/', [cookie('ds_user_id', '77'), cookie('sessionid', 'abc')]);
    }
    if (pathname === '/do-challenge') {
      return redirect('/challenge/1/', [cookie('ds_user_id', '77'), cookie('sessionid', 'abc')]);
    }
    if (pathname.startsWith('/challenge')) return html('<a href="/">Continue</a>');
    if (pathname !== '/' || !loggedIn) {
      return html('<a href="/do-login">Log in</a> <a href="/do-challenge">Need check</a>');
    }
    html(`${platform === 'instagram' ? INSTAGRAM : THREADS}<script>${SCRIPT}</script>`);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    site: { loginUrl: `${base}/accounts/login/`, homeUrl: `${base}/`, domains: ['127.0.0.1'] },
    stop: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
