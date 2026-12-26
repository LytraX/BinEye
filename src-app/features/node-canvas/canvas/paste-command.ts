/**
 * Paste as a command, of a button or a menu, for a sheet that takes Ctrl+V (`useSheetPaste`): what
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
import { formatShortcut } from '@ui/menu/utils';
import { isHTMLElement } from '@ui/owner-window';
import { isVSCode } from '@utils/system';

/** Whether a sheet took what it was given; a promise takes it, and tells later what came of it */
export type Taken = boolean | Promise<boolean>;

export interface PastingSheet {
  canvas: () => HTMLElement | null;
  paste: (data: DataTransfer, at: Point | null) => Taken;
}

interface Asked {
  at: Point | null;
  answered: (taken: Taken) => void;
}

/** The sheet shown: a hidden tool's effects are stopped */
let shown: PastingSheet | null = null;
/** A command that waits for its `paste` event */
let asked: Asked | null = null;

/** An event that comes at all comes at once: the content is read when it's asked for */
const EVENT_WAIT_MS = 1000;

export function followPasteCommand(sheet: PastingSheet) {
  shown = sheet;
  return {
    waits: () => asked !== null,
    /** Gives a command's paste to the sheet; false for one of the user's own key */
    answer(data: DataTransfer): boolean {
      if (!asked) return false;
      const { at, answered } = asked;
      asked = null;
      answered(sheet.paste(data, at));
      return true;
    },
    stop() {
      if (shown === sheet) shown = null;
    },
  };
}

/** Has the page paste, by `start`; whether the sheet took anything, null when no event came */
function pasteEvent(at: Point | null, start: () => Taken): Promise<boolean | null> {
  return new Promise(resolve => {
    const one: Asked = { at, answered: resolve };
    asked = one;
    const giveUp = () => {
      if (asked === one) asked = null;
      resolve(null);
    };
    setTimeout(giveUp, EVENT_WAIT_MS);
    void Promise.resolve(start()).then(started => started || giveUp(), giveUp);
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
  if (!sheet?.canvas()) return;
  // A field would take the paste, and a button would keep the keys pressed next
  const { activeElement } = document;
  if (isHTMLElement(activeElement)) activeElement.blur();

  const { pasteClipboard } = window;
  if (pasteClipboard) {
    const start = async () => (await pasteClipboard()).success;
    if (!(await pasteEvent(at, start))) showSnack(i18n.t('ui.paste.nothing'));
    return;
  }
  if (isVSCode) {
    const taken = await pasteEvent(at, () => document.execCommand('paste'));
    if (taken === false) showSnack(i18n.t('ui.paste.nothing'));
    if (taken !== null) return;
  }
  try {
    if (await sheet.paste(await readClipboard(), at)) return;
    // Copied files look the same to a page as an empty clipboard
    showSnack(i18n.t('ui.paste.maybeFiles', { keys: pasteKeys() }));
  } catch {
    showSnack(i18n.t('ui.paste.byKeys', { keys: pasteKeys() }));
  }
}
