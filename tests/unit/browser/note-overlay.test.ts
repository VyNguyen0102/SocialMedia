import { expect, it, vi } from 'vitest';
import { placeNote } from '../../../src/main/browser/note-overlay';

vi.mock('electron', () => ({ WebContentsView: class {} }));

it('the note stays at the bottom left of its page, and inside it', () => {
  const pane = { x: 200, y: 180, width: 790, height: 470 };
  expect(placeNote(pane, false)).toEqual({ x: 242, y: 572, width: 56, height: 56 });
  expect(placeNote(pane, true)).toEqual({ x: 242, y: 232, width: 356, height: 396 });
  // A small window: the editor shrinks.
  expect(placeNote({ ...pane, width: 300, height: 200 }, true)).toEqual({
    ...{ x: 242, y: 180, width: 258, height: 178 },
  });
});
