/**
 * The desktop's Edit menu (macOS): its Undo and Redo are the focused field's own in a field, else
 * those of the tool the reader acts in. The page's are its own elements' while it shows a tool
 * without a history; a tool's other window has that tool's, whatever the page shows.
 */
import { everyWindow, focusedWindow } from '@ui/owner-window';
import type { DesktopBindings } from '@shared/host/bindings';
import type { HistoryDirection } from './history';

/** A tool's undo and redo, as the menu needs them */
export interface MenuHistory {
  useStore: {
    getState: () => { undo: unknown; redo: unknown };
    subscribe: (changed: () => void) => () => void;
  };
  run: (direction: HistoryDirection) => void;
  /** A field with an undo of its own */
  textField: (target: EventTarget | null) => boolean;
}

interface Keeper {
  history: MenuHistory;
  /** The window it's the tool of: the page's, or the tool's own other one */
  win: Window;
}

/** Who keeps the menu now: the page while it shows a tool with a history, a tool's open window */
const keepers: Keeper[] = [];
let stopMenu: (() => void) | null = null;
let updateMenu: (() => void) | null = null;
let followHistories: (() => void) | null = null;

/** The history the menu acts on: the window's tool's, else the last one there is */
function keeperOf(win: Window): Keeper | undefined {
  return keepers.filter(keeper => keeper.win === win).at(-1) ?? keepers.at(-1);
}

function followMenu(): () => void {
  const bindings = globalThis as Partial<DesktopBindings>;
  let toldOwn: boolean | undefined;
  /** Whose undo the menu has: the focused field's own, or the tool's */
  const ownsUndo = (win: Window, keeper: Keeper) =>
    keeper.history.textField(win.document.activeElement) || keeper.win !== win;
  updateMenu = () => {
    const win = focusedWindow();
    const keeper = keeperOf(win);
    if (!bindings.__bmHistoryMenu || !keeper) return;
    const { undo, redo } = keeper.history.useStore.getState();
    const own = ownsUndo(win, keeper);
    toldOwn = own;
    void bindings.__bmHistoryMenu(own, Boolean(undo), Boolean(redo)).catch(console.error);
  };
  const changed = () => updateMenu?.();
  // A field can start and stop having an undo of its own while it keeps the focus: with a text
  // being typed in it, and after Enter or Escape. Its attribute is drawn after the event
  const typed = () =>
    queueMicrotask(() => {
      const win = focusedWindow();
      const keeper = keeperOf(win);
      if (keeper && ownsUndo(win, keeper) !== toldOwn) changed();
    });
  const menuCommand = (event: Event) => {
    keeperOf(focusedWindow())?.history.run((event as CustomEvent<HistoryDirection>).detail);
  };
  const offWindows = everyWindow(win => {
    const { document: doc } = win;
    doc.addEventListener('blur', changed, true);
    doc.addEventListener('focusin', changed);
    doc.addEventListener('focusout', changed);
    doc.addEventListener('input', typed);
    doc.addEventListener('keyup', typed);
    // Another window to the front, with no field in it focused
    win.addEventListener('focus', changed);
    win.addEventListener('blur', changed);
    return () => {
      doc.removeEventListener('blur', changed, true);
      doc.removeEventListener('focusin', changed);
      doc.removeEventListener('focusout', changed);
      doc.removeEventListener('input', typed);
      doc.removeEventListener('keyup', typed);
      win.removeEventListener('focus', changed);
      win.removeEventListener('blur', changed);
    };
  });
  // eslint-disable-next-line no-restricted-properties -- the host tells the page, whichever window is in front
  window.addEventListener('bineye-history', menuCommand);
  const histories = new Map<MenuHistory, () => void>();
  followHistories = () => {
    const kept = new Set(keepers.map(keeper => keeper.history));
    for (const [history, off] of histories) {
      if (kept.has(history)) continue;
      off();
      histories.delete(history);
    }
    for (const history of kept)
      if (!histories.has(history)) histories.set(history, history.useStore.subscribe(changed));
  };
  return () => {
    offWindows();
    for (const off of histories.values()) off();
    // eslint-disable-next-line no-restricted-properties -- as above
    window.removeEventListener('bineye-history', menuCommand);
    updateMenu = null;
    followHistories = null;
    void bindings.__bmHistoryMenu?.(true, false, false).catch(console.error);
  };
}

/** The menu has this history's undo and redo in `win`, the page's window or the tool's other one */
export function keepHistoryMenu(history: MenuHistory, win: Window): () => void {
  const keeper: Keeper = { history, win };
  keepers.push(keeper);
  stopMenu ??= followMenu();
  followHistories?.();
  updateMenu?.();
  return () => {
    const at = keepers.indexOf(keeper);
    if (at < 0) return;
    keepers.splice(at, 1);
    if (keepers.length) {
      followHistories?.();
      updateMenu?.();
    } else {
      stopMenu?.();
      stopMenu = null;
    }
  };
}
