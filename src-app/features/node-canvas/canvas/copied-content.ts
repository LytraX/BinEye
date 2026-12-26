/**
 * Nodes on the clipboard, for every tool on the node canvas: how the tool's text of them is put
 * there and found again.
 *
 * It goes in an attribute of an HTML element: HTML is the one content that every browser and web
 * view gives to a page of another address too. A type of the app's own is beside it, so the names of
 * the formats alone tell what the clipboard has (HOST.md, "Paste"). There's no plain text: a field
 * takes nothing of it.
 */
import { noteCopiedNodes } from '@ui/clipboard-kind';

const MARK = 'application/x-bineye-nodes';
const ATTRIBUTE = 'data-bineye-nodes';

const ESCAPES: Record<string, string> = { '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' };

/** `count`: how many nodes the text has */
export function putCopied(data: Pick<DataTransfer, 'setData'>, text: string, count: number): void {
  const value = text.replace(/[&"<>]/g, c => ESCAPES[c]);
  data.setData(MARK, '1');
  data.setData('text/html', `<span ${ATTRIBUTE}="${value}"></span>`);
  noteCopiedNodes(count);
}

/** The text that `putCopied` was given, or null when the clipboard has no nodes */
export function copiedText(data: Pick<DataTransfer, 'getData'>): string | null {
  const html = data.getData('text/html');
  if (!html.includes(ATTRIBUTE)) return null;
  const page = new DOMParser().parseFromString(html, 'text/html');
  return page.querySelector(`[${ATTRIBUTE}]`)?.getAttribute(ATTRIBUTE) ?? null;
}

/**
 * Puts nodes on the clipboard without the user's own Ctrl+C: a button's copy, or one whose values
 * were read meanwhile. False when the browser doesn't let the page
 */
export function writeCopied(text: string, count: number): boolean {
  let written = false;
  const copy = (e: ClipboardEvent) => {
    if (!e.clipboardData) return;
    putCopied(e.clipboardData, text, count);
    e.preventDefault();
    e.stopImmediatePropagation();
    written = true;
  };
  // WebKit copies nothing selected only where this is refused
  const allow = (e: Event) => e.preventDefault();
  window.addEventListener('copy', copy, true);
  window.addEventListener('beforecopy', allow, true);
  try {
    document.execCommand('copy');
  } finally {
    window.removeEventListener('copy', copy, true);
    window.removeEventListener('beforecopy', allow, true);
  }
  return written;
}
