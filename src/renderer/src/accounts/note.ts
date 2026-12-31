/** The tags a note may have, and the ones that browsers and pasted text use for the same thing. */
const TAGS: Partial<Record<string, string>> = {
  ...{ B: 'b', STRONG: 'b', I: 'i', EM: 'i', U: 'u', S: 's', STRIKE: 's', DEL: 's' },
  ...{ UL: 'ul', OL: 'ol', LI: 'li', BR: 'br', DIV: 'div', P: 'div' },
  ...{ H1: 'div', H2: 'div', H3: 'div', H4: 'div', H5: 'div', H6: 'div', TR: 'div' },
};
const DROPPED = 'script, style, title, template, noscript, iframe, object, svg, math';

function copyChildren(from: Node, to: Node, doc: Document): void {
  for (const child of from.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      to.appendChild(doc.createTextNode(child.nodeValue ?? ''));
    } else if (child instanceof Element && !child.matches(DROPPED)) {
      const tag = TAGS[child.tagName];
      // Other elements keep only their text.
      copyChildren(child, tag ? to.appendChild(doc.createElement(tag)) : to, doc);
    }
  }
}

/** Keeps the basic formatting only: no attributes, links, images or scripts. '' if there is no text. */
export function cleanNote(html: string): string {
  // Nothing in a parsed document runs or loads.
  const source = new DOMParser().parseFromString(html, 'text/html');
  const target = document.implementation.createHTMLDocument('');
  copyChildren(source.body, target.body, target);
  return target.body.textContent.trim() === '' ? '' : target.body.innerHTML;
}
