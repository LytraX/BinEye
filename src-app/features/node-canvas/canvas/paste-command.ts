/**
 * Paste as a command, of a button or a menu, for a sheet that takes Ctrl+V (`useSheetClipboard`): what
 * is on the clipboard comes the same way in. A page can't paste by itself:
 * - on the desktop the host has its web view paste (HOST.md, "Paste"), so the page's `paste` event
 *   comes, with the files and their paths;
 * - in VS Code the browser's own command does the same;
 * - a browser gives a page the clipboard once the user allows it, without the files.
 */
import i18n from 'i18next';
import type { Point } from '@shared/domain/geometry';
import { shortcutKeys } from '@shared/shortcuts/shortcuts';
import { showSnack } from '@shared/ui/snack';
import { watchForNothing } from '@ui/clipboard-kind';
import { formatShortcut } from '@ui/menu/utils';
import { isHTMLElement } from '@ui/owner-window';
import { isVSCode } from '@utils/system';
import { isTyping } from '@utils/typing-target';

/** Whether a sheet took what it was given; a promise takes it, and tells later what came of it */
export type Taken = boolean | Promise<boolean>;

export interface PastingSheet {
  canvas: () => HTMLElement | null;
  paste: (data: DataTransfer, at: Point | null) => Taken;
  /** Tells one sheet from another, of those that the canvas shows one after the other */
  current: () => unknown;
}

interface Asked {
  at: Point | null;
  isStillShown: () => boolean;
  answered: (taken: Taken) => void;
}

/** The sheet shown: a hidden tool's effects are stopped */
let shown: PastingSheet | null = null;
/** A command that waits for its `paste` event */
let asked: Asked | null = null;
/** A command isn't done: a browser may be asking its user */
let busy = false;

/** The event comes within milliseconds, and later on a system that is busy or hangs */
const LATE_MS = 10_000;

export function followPasteCommand(sheet: PastingSheet) {
  shown = sheet;
  // The command took the focus from every field: a paste in one is the user's own
  const isCommands = (target: EventTarget | null) => asked !== null && !isTyping(target);
  return {
    isCommands,
    /** Gives a command's paste to the sheet; false for one of the user's own key */
    answer({ target }: Event, data: DataTransfer): boolean {
      if (!asked || !isCommands(target)) return false;
      const { at, isStillShown, answered } = asked;
      asked = null;
      answered(!isStillShown() || sheet.paste(data, at));
      return true;
    },
    stop() {
      if (shown === sheet) shown = null;
    },
  };
}

/** Pastes on the sheet shown what a paste somewhere else on the page brought */
export const pasteData = (data: DataTransfer, at: Point): Taken => shown?.paste(data, at) ?? false;

/**
 * Has the page paste, by `start`: whether the sheet took anything. `late`: no event so far, and one
 * may still come
 */
function pasteEvent(
  one: Omit<Asked, 'answered'>,
  start: () => Taken
): Promise<boolean | 'refused' | 'late'> {
  return new Promise(resolve => {
    const waiting: Asked = { ...one, answered: taken => (clearTimeout(timer), resolve(taken)) };
    const giveUp = (why: 'refused' | 'late') => {
      if (asked !== waiting) return;
      clearTimeout(timer);
      asked = null;
      resolve(why);
    };
    const timer = setTimeout(giveUp, LATE_MS, 'late');
    asked = waiting;
    void Promise.resolve(start()).then(
      started => started || giveUp('refused'),
      () => giveUp('refused')
    );
  });
}

/** What a browser gives a page of the clipboard, as a paste's event has it */
async function readClipboard(): Promise<DataTransfer> {
  const data = new DataTransfer();
  for (const item of await navigator.clipboard.read()) {
    for (const type of item.types) {
      const blob = await item.getType(type);
      // Named as the picture of a paste's event is
      if (type.startsWith('image/')) data.items.add(new File([blob], 'image.png', { type }));
      else if (type.startsWith('text/')) data.setData(type, await blob.text());
    }
  }
  return data;
}

const pasteKeys = () => formatShortcut(shortcutKeys('sheet.paste'));

/** Pastes on the sheet shown, at `at` in the window, or in the middle of what shows */
export async function pasteOnSheet(at: Point | null): Promise<void> {
  const sheet = shown;
  if (busy || !sheet?.canvas()) return;
  // A field would take the paste, and a button would keep the keys pressed next
  const { activeElement } = document;
  if (isHTMLElement(activeElement)) activeElement.blur();
  // Its caret stays there, and a paste goes to the caret
  document.getSelection()?.removeAllRanges();

  const current = sheet.current();
  const isStillShown = () => shown === sheet && sheet.current() === current;
  busy = true;
  try {
    const said = await pasteBy(sheet, { at, isStillShown });
    if (said && isStillShown()) showSnack(said);
  } finally {
    busy = false;
  }
}

/** The way of the host; what is said when nothing came of it */
async function pasteBy(sheet: PastingSheet, one: Omit<Asked, 'answered'>): Promise<string | null> {
  const nothing = i18n.t('ui.paste.nothing');
  const { pasteClipboard } = window;
  if (pasteClipboard) {
    const foundNothing = watchForNothing();
    const taken = await pasteEvent(one, async () => (await pasteClipboard()).success);
    if (taken === false) foundNothing();
    return taken === false || taken === 'refused' ? nothing : null;
  }
  if (isVSCode) {
    // The event comes within the command, or not at all
    const taken = await pasteEvent(one, () => (document.execCommand('paste'), false));
    if (taken !== 'refused') return taken ? null : nothing;
  }
  try {
    const data = await readClipboard();
    if (!one.isStillShown() || (await sheet.paste(data, one.at))) return null;
    // Copied files look the same to a page as an empty clipboard
    return i18n.t('ui.paste.maybeFiles', { keys: pasteKeys() });
  } catch {
    return i18n.t('ui.paste.byKeys', { keys: pasteKeys() });
  }
}
