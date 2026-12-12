import { useEffect } from 'react';
import { ShortcutManager, shortcutManager } from '@services/shortcut-manager';
import { isMacOS, isVSCode } from '@utils/system';
import {
  everyWindow,
  focusedWindow,
  isHTMLElement,
  isInputElement,
  isNode,
  isTextAreaElement,
} from '@ui/owner-window';
import type { DesktopBindings } from '@shared/host/bindings';
import {
  applyHistory,
  finishHistoryTyping,
  flushHistory,
  historyTyping,
  historyTypingTarget,
  useHistoryStore,
  type HistoryDirection,
} from '@/bitsmixer/stores/history';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { actionReplacesField } from '@/bitsmixer/stores/param-action-edit';

const mac = isMacOS || (typeof navigator !== 'undefined' && /Mac/.test(navigator.platform));

export function historyKeys(direction: HistoryDirection): string {
  const modifier = mac ? 'Cmd' : 'Ctrl';
  return direction === 'undo' ? modifier + '+Z' : modifier + '+Shift+Z';
}

export function runHistory(direction: HistoryDirection): void {
  const { busy, reopen } = useDocStore.getState();
  if (isVSCode || busy || reopen) return;
  applyHistory(direction);
}

/** Fields whose typing makes one history step */
function typingField(target: EventTarget | null): target is HTMLElement {
  return (
    isHTMLElement(target) &&
    (target.isContentEditable ||
      isTextAreaElement(target) ||
      (isInputElement(target) && /^(text|search|number|password|url|email|tel)$/.test(target.type)))
  );
}

/**
 * Fields with an undo of their own. The Input's hex editor takes keys in a hidden textarea whose
 * own undo is empty: its edits are history steps, so its undo keys are the sheet's.
 */
function textField(target: EventTarget | null): target is HTMLElement {
  return typingField(target) && !target.hasAttribute('data-bm-input-keys');
}

const TEXT_EDIT_KEYS = new Set(['a', 'c', 'v', 'x', 'y', 'z']);

/**
 * A pointer press elsewhere or a command chord is an action of its own: the typing before it is
 * a step already, so the action never joins it. In one window; the press that ends a field's
 * typing can be in another one than the field's.
 */
function guardGestures(doc: Document): () => void {
  const press = (event: PointerEvent) => {
    const target = historyTypingTarget();
    if (
      target &&
      event.target !== target &&
      !(isNode(target) && isNode(event.target) && target.contains(event.target)) &&
      !actionReplacesField(event.target, target)
    )
      flushHistory();
  };
  const chord = (event: KeyboardEvent) => {
    if (!historyTypingTarget()) return;
    if (!(event.ctrlKey || event.metaKey || event.altKey)) return;
    if (!event.altKey && TEXT_EDIT_KEYS.has(event.key.toLowerCase())) return;
    if (['Control', 'Meta', 'Alt', 'Shift'].includes(event.key)) return;
    flushHistory();
  };
  doc.addEventListener('pointerdown', press, true);
  doc.addEventListener('keydown', chord, true);
  return () => {
    doc.removeEventListener('pointerdown', press, true);
    doc.removeEventListener('keydown', chord, true);
  };
}

/** The guards in every window drawn into */
export function installHistoryGestureGuards(): () => void {
  return everyWindow(({ document: doc }) => guardGestures(doc));
}

/** The typing in one window that makes the history's steps */
function followTyping(doc: Document): () => void {
  const input = (event: Event) => {
    // Only typing that changes the document is a step: a search box changes nothing
    if (typingField(event.target)) historyTyping(event.target, undefined, true);
  };
  const blur = (event: FocusEvent) => {
    if (event.target) finishHistoryTyping(event.target);
  };
  const key = (event: KeyboardEvent) => {
    if (!typingField(event.target)) return;
    if (event.key === 'Enter' && !event.isComposing) finishHistoryTyping(event.target);
  };
  const unguard = guardGestures(doc);
  doc.addEventListener('input', input, true);
  doc.addEventListener('blur', blur, true);
  doc.addEventListener('keydown', key, true);
  return () => {
    unguard();
    doc.removeEventListener('input', input, true);
    doc.removeEventListener('blur', blur, true);
    doc.removeEventListener('keydown', key, true);
  };
}

/** Undo's and redo's keys: a field with an undo of its own keeps them */
function registerHistoryKeys(manager: ShortcutManager): () => void {
  const keyAllowed = (event: KeyboardEvent) =>
    !event.defaultPrevented &&
    !textField(event.target) &&
    (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey);
  const off = [
    manager.registerKey(['ctrl', 'z'], () => runHistory('undo'), keyAllowed),
    manager.registerKey(['ctrl', 'shift', 'z'], () => runHistory('redo'), keyAllowed),
  ];
  if (!mac) off.push(manager.registerKey(['ctrl', 'y'], () => runHistory('redo'), keyAllowed));
  return () => {
    for (const stop of off) stop();
  };
}

/** Who keeps the desktop's Edit menu now: the page while it shows the tool, an open window */
const menuKeepers = { page: 0, window: 0 };
let stopMenu: (() => void) | null = null;
let updateMenu: (() => void) | null = null;

/**
 * The desktop's Edit menu (macOS): its Undo and Redo are the focused field's own in a field, else
 * the sheet's, in the window the reader acts in. The page's are its own elements' while it shows
 * another tool
 */
function followHistoryMenu(): () => void {
  const bindings = globalThis as Partial<DesktopBindings>;
  updateMenu = () => {
    if (!bindings.__bmHistoryMenu) return;
    const { undo, redo } = useHistoryStore.getState();
    const win = focusedWindow();
    const own = textField(win.document.activeElement) || (win === window && !menuKeepers.page);
    void bindings.__bmHistoryMenu(own, Boolean(undo), Boolean(redo)).catch(console.error);
  };
  const changed = () => updateMenu?.();
  const menuCommand = (event: Event) => {
    runHistory((event as CustomEvent<HistoryDirection>).detail);
  };
  const offWindows = everyWindow(win => {
    const { document: doc } = win;
    doc.addEventListener('blur', changed, true);
    doc.addEventListener('focusin', changed);
    doc.addEventListener('focusout', changed);
    // Another window to the front, with no field in it focused
    win.addEventListener('focus', changed);
    win.addEventListener('blur', changed);
    return () => {
      doc.removeEventListener('blur', changed, true);
      doc.removeEventListener('focusin', changed);
      doc.removeEventListener('focusout', changed);
      win.removeEventListener('focus', changed);
      win.removeEventListener('blur', changed);
    };
  });
  // eslint-disable-next-line no-restricted-properties -- the desktop's menu tells the page
  window.addEventListener('bineye-history', menuCommand);
  const offHistory = useHistoryStore.subscribe(changed);
  return () => {
    offWindows();
    offHistory();
    // eslint-disable-next-line no-restricted-properties -- the desktop's menu tells the page
    window.removeEventListener('bineye-history', menuCommand);
    updateMenu = null;
    void bindings.__bmHistoryMenu?.(true, false, false).catch(console.error);
  };
}

function keepHistoryMenu(page: boolean): () => void {
  const keeper = page ? 'page' : 'window';
  menuKeepers[keeper]++;
  stopMenu ??= followHistoryMenu();
  updateMenu?.();
  let kept = true;
  return () => {
    if (!kept) return;
    kept = false;
    menuKeepers[keeper]--;
    if (menuKeepers.page || menuKeepers.window) updateMenu?.();
    else {
      stopMenu?.();
      stopMenu = null;
    }
  };
}

/**
 * Undo, redo and the typing's steps in the windows drawn into besides the page's, whatever the page
 * shows: a hidden tool's effects are stopped, so the window's own content keeps these
 * (sidebar-window-view.tsx). The page's are `useHistoryControls`, each window's here: no window has
 * the listeners twice. Undo and redo are the only shortcuts of the app's in another window
 */
export function installWindowHistory(): () => void {
  const keys = new ShortcutManager();
  if (!isVSCode) registerHistoryKeys(keys);
  const chord = (event: KeyboardEvent) => void keys.handleKeyDown(event);
  const offMenu = keepHistoryMenu(false);
  const offWindows = everyWindow(win => {
    if (win === window) return;
    const stopTyping = followTyping(win.document);
    win.addEventListener('keydown', chord);
    return () => {
      stopTyping();
      win.removeEventListener('keydown', chord);
    };
  });
  return () => {
    offWindows();
    offMenu();
  };
}

/**
 * The history's keys and the typing that makes its steps in the page itself, while the tool is
 * shown, and the desktop's Edit menu. Another window has its own (`installWindowHistory`)
 */
export function useHistoryControls(): void {
  useEffect(() => {
    const off: (() => void)[] = [followTyping(document)];
    if (!isVSCode) off.push(registerHistoryKeys(shortcutManager));

    // VS Code forwards window keydowns to the workbench. Let the browser apply a
    // field's native undo by keeping these events inside the document.
    const fieldKey = (event: KeyboardEvent) => {
      if (!isVSCode || !textField(event.target) || event.altKey) return;
      if ((event.ctrlKey || event.metaKey) && (event.code === 'KeyZ' || event.code === 'KeyY'))
        event.stopPropagation();
    };
    off.push(
      everyWindow(({ document: doc }) => {
        doc.addEventListener('keydown', fieldKey);
        return () => doc.removeEventListener('keydown', fieldKey);
      })
    );
    off.push(keepHistoryMenu(true));
    return () => {
      for (const stop of off) stop();
    };
  }, []);
}
