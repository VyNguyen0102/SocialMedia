export interface Bookmark {
  id: string;
  accountId: string;
  url: string;
  name: string;
}

export const BOOKMARK_NAME_MAX = 100;

const TRACKING = /^(__.*|fbclid|igsh|igshid|mibextid|ref|refsrc|rdid|share_url|xmt|slof)$/;

/** The address without the parts that only say where the visitor came from. */
export function cleanAddress(address: string): string {
  if (!URL.canParse(address)) return address;
  const url = new URL(address);
  for (const name of [...url.searchParams.keys()]) {
    if (TRACKING.test(name)) url.searchParams.delete(name);
  }
  url.hash = '';
  return url.href;
}

/** The title of a page without its counter of new messages and the website's name. */
export function pageName(title: string): string {
  return title
    .replace(/^\(\d+\+?\)\s*/, '')
    .replace(/\s*[|•-]\s*(Facebook|Instagram|Threads)$/, '')
    .trim()
    .slice(0, BOOKMARK_NAME_MAX);
}
