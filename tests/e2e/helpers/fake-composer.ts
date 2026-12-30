/** What the page counts: things that only the user may do. */
export interface ComposerState {
  text: string;
  files: string[];
  posts: number;
  submits: number;
  enters: number;
}

/** A start page with a box for new posts. It uses either roles or Vietnamese labels only. */
export function composerPage({ roles = true, lossy = false } = {}): string {
  const button = (label: string, attributes: string) =>
    roles
      ? `<div role="button" tabindex="0" ${attributes}><span>${label}</span></div>`
      : `<button type="button" ${attributes}>${label}</button>`;
  return `<!doctype html><meta charset="utf-8"><title>Fake</title>
    <div ${roles ? 'aria-label="Create a post"' : ''}>
      ${button(roles ? "What's on your mind, Lan?" : 'Lan ơi, bạn đang nghĩ gì thế?', 'id="trigger"')}
    </div>
    <form id="form" ${roles ? 'role="dialog"' : ''} hidden>
      <div id="box" contenteditable="true" ${
        roles ? 'role="textbox"' : 'aria-label="Bạn đang nghĩ gì thế?"'
      } style="min-height: 60px"></div>
      <div id="previews"></div>
      ${button(roles ? 'Photo/video' : 'Ảnh/video', 'id="photo"')}
      <button id="post" aria-label="${roles ? 'Post' : 'Đăng'}">${roles ? 'Post' : 'Đăng'}</button>
    </form>
    <script>
      const $ = (id) => document.getElementById(id);
      window.counts = { posts: 0, submits: 0, enters: 0 };
      $('trigger').onclick = () => setTimeout(() => { $('form').hidden = false; }, 100);
      $('photo').onclick = () => {
        if (document.querySelector('input')) return;
        const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true });
        input.onchange = () => {
          for (const file of input.files) {
            const video = file.type.startsWith('video/');
            const preview = document.createElement(video ? 'video' : 'img');
            preview.src = URL.createObjectURL(file);
            preview.style = 'width: 40px; height: 40px';
            $('previews').append(preview);
          }
        };
        $('form').append(input);
      };
      $('post').onclick = () => { window.counts.posts++; };
      $('form').onsubmit = (event) => { event.preventDefault(); window.counts.submits++; };
      document.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') window.counts.enters++;
      });
      $('box').addEventListener('paste', (event) => {
        event.preventDefault();
        let text = event.clipboardData.getData('text/plain');
        if (${lossy}) text = [...text].filter((_, index) => index % 2 === 0).join('');
        for (const line of text.split('\\n')) {
          const row = document.createElement('div');
          if (line === '') row.append(document.createElement('br'));
          else row.textContent = line;
          $('box').append(row);
        }
      });
    </script>`;
}

export const READ_COMPOSER = `({
  ...window.counts,
  text: document.getElementById('box').innerText,
  files: [...(document.querySelector('input')?.files ?? [])].map(({ name }) => name),
})`;
