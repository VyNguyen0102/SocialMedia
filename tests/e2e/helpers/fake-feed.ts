/** Newer pages have the numbers only in the buttons. */
const BUTTONS = [
  ['like', '11K'],
  ['comment', '113'],
  ['share', '208'],
]
  .map(
    ([name, count]) =>
      `<div role="button"><div data-ad-rendering-role="${name}_button"></div><span>${count}</span></div>`,
  )
  .join('');

/** A group with three posts. The third appears after scrolling, when the first goes away. */
export function facebookFeed(origin: string): string {
  const post = (index: number, name: string, message: string, link: string, counts: string) =>
    `<div aria-posinset="${index}" id="post${index}">
      <h3><span><a href="/u/${index}">${name}</a></span></h3>
      <a href="${origin}${link}?__cft__[0]=abc&__tn__=R#x">1h</a>
      ${message}
      <div>${counts}</div>
      <div role="button" onclick="clicks.push('like')">Like</div>
      <div role="article"><h3>Someone</h3><div dir="auto">A comment that is much longer than the post itself</div>
        <div role="button" onclick="clicks.push('comment')">See more</div></div>
    </div>`;
  return `<!doctype html><meta charset="utf-8"><title>(3) Hội Mẹ Bỉm | Facebook</title>
    <script>window.clicks = [];
      const more = () => { clicks.push('more');
        setTimeout(() => { document.getElementById('long').innerHTML = 'Mở đầu bài dài<br>Phần còn lại 100% <div role="button" style="display: inline">See less</div>'; }, 200); };
      const scrolled = () => { document.getElementById('post1').remove();
        document.getElementById('later').hidden = false; };
    </script>
    <div role="feed">
      ${post(
        ...([
          1,
          'Shop Lan',
          '<div data-ad-rendering-role="story_message"><div dir="auto">Bài ngắn</div></div>',
        ] as const),
        ...([
          '/groups/1/posts/11/',
          '<span>Tất cả cảm xúc:</span> <span>1,2K</span> <span>34 bình luận</span> <span>5 lượt chia sẻ</span>',
        ] as const),
      )}
      ${post(
        ...([
          2,
          'Minh',
          '<div data-ad-rendering-role="story_message" id="long">Mở đầu bài dài… <div role="button" style="display: inline" onclick="more()">Xem thêm</div></div>',
        ] as const),
        ...(['/groups/1/posts/12/', ''] as const),
      )}
      <div id="later" hidden>${post(3, 'Hoa', '<div dir="auto">Bài nền màu</div>', '/groups/1/posts/13/', BUTTONS)}</div>
    </div>`;
}

/** A group that loads 10 posts at a time while scrolling, 30 in all, and repeats one. */
export const LONG_FEED = `<!doctype html><meta charset="utf-8"><title>Hội Mẹ Bỉm | Facebook</title>
  <style>.post { min-height: 250px; }</style><div role="feed" id="feed"></div>
  <script>
    const order = [...Array(30).keys()];
    order.splice(20, 0, 3);
    let next = 0;
    const button = (name, count) => '<div role="button"><div data-ad-rendering-role="' + name + '_button"></div><span>' + (count || '') + '</span></div>';
    const add = () => {
      for (const index of order.slice(next, next + 10)) {
        const post = document.createElement('div');
        post.className = 'post';
        post.setAttribute('aria-posinset', String(index));
        post.innerHTML = '<h3><a href="/u">Người ' + (index % 4) + '</a></h3><div data-ad-rendering-role="story_message">Bài số ' + index +
          (index === 29 ? '… <div role="button" style="display: inline" class="more">Xem thêm</div>' : ' hết') + '</div>' +
          button('like', index * 10) + button('comment', index);
        document.getElementById('feed').append(post);
      }
      next += 10;
    };
    add();
    addEventListener('click', ({ target }) => {
      if (target.className === 'more') target.parentElement.textContent = 'Bài số 29 và phần còn lại';
    });
    let loading = false;
    addEventListener('scroll', () => {
      if (loading || innerHeight + scrollY < document.body.scrollHeight - 300) return;
      loading = true;
      setTimeout(() => { add(); loading = false; }, 100);
    });
  </script>`;

export const THREADS_FEED = `<!doctype html><meta charset="utf-8"><title>Threads</title>
  <div data-pressable-container="true">
    <a href="/@quan.cf"><span dir="auto">quan.cf</span></a>
    <a href="/@quan.cf/post/Abc"><time datetime="2026-01-05T08:00:00.000Z">2d</time></a>
    <div><span dir="auto">Dòng một</span><span dir="auto">Dòng hai <a href="/tag/x">#x</a></span></div>
    <div role="button"><svg width="9" height="9"><title>Like</title></svg><span dir="auto">1.234</span></div>
    <div role="button"><svg aria-label="Reply" width="9" height="9"></svg><span dir="auto">7</span></div>
  </div>`;
