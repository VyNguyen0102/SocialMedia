import { WebContentsView, type BrowserWindow, type WebContents } from 'electron';
import type { PaneBounds } from '../../shared/browser/tabs';
import { mainWindowOptions } from '../window';

/** Distance of the view from the left and bottom edge of the web page. */
const LEFT = 42;
const BOTTOM = 22;
/** The button and its shadow. The view takes the clicks of its whole area, so it stays small. */
const BUTTON = { width: 56, height: 56 };
const EDITOR = { width: 356, height: 396 };

type Rectangle = Omit<PaneBounds, 'accountId'>;

/** Place of the view inside a web page, in the page's own units. */
export function placeNote(pane: Rectangle, open: boolean): Rectangle {
  const wanted = open ? EDITOR : BUTTON;
  const width = Math.max(0, Math.min(wanted.width, pane.width - LEFT));
  const height = Math.max(0, Math.min(wanted.height, pane.height - BOTTOM));
  return { x: pane.x + LEFT, y: pane.y + pane.height - BOTTOM - height, width, height };
}

export interface NoteOverlay {
  /** Shows the button over this web page. */
  show(win: BrowserWindow, pane: Rectangle): void;
  hide(): void;
  setOpen(open: boolean): void;
  contents(): WebContents | null;
  destroy(): void;
}

export interface NoteOverlayDeps {
  /** Loads this route of the app. */
  loadApp: (contents: WebContents, hash: string) => void;
  getLanguage: () => string;
  onCreated: (contents: WebContents) => void;
}

/**
 * The note button floats over the web page. The app's own page lies below all web pages, so the
 * button needs a view of its own.
 */
export function createNoteOverlay(deps: NoteOverlayDeps): NoteOverlay {
  let view: WebContentsView | null = null;
  let language = '';
  let open = false;
  let shown: { win: BrowserWindow; pane: Rectangle } | null = null;

  const place = (): void => {
    if (!view || !shown) return;
    const zoom = shown.win.webContents.getZoomFactor();
    const { x, y, width, height } = placeNote(shown.pane, open);
    view.setBounds({
      x: Math.round(x * zoom),
      y: Math.round(y * zoom),
      width: Math.round(width * zoom),
      height: Math.round(height * zoom),
    });
  };

  return {
    show(win, pane) {
      shown = { win, pane };
      if (!view) {
        view = new WebContentsView({ webPreferences: mainWindowOptions().webPreferences ?? {} });
        view.setBackgroundColor('#00000000');
        deps.onCreated(view.webContents);
        deps.loadApp(view.webContents, '/note');
      } else if (language !== deps.getLanguage()) {
        open = false;
        view.webContents.reload();
      }
      language = deps.getLanguage();
      // New tabs are added above it.
      if (win.contentView.children.at(-1) !== view) win.contentView.addChildView(view);
      place();
      view.setVisible(true);
    },
    hide() {
      shown = null;
      view?.setVisible(false);
    },
    setOpen(next) {
      open = next;
      place();
    },
    contents: () => view?.webContents ?? null,
    destroy() {
      view?.webContents.close();
      view = null;
      shown = null;
      open = false;
    },
  };
}
