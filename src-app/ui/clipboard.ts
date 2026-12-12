/**
 * WebView2, WebKitGTK, WKWebView, the VS Code webview and the browser all use `navigator.clipboard`:
 * the hosts supply no clipboard bridge. Text can also use the page's legacy Copy command. A copy
 * goes through the window the reader acts in (the focused one, when the app draws in several):
 * a browser refuses a write from a document without the focus.
 */
import { create } from 'zustand';
import { focusedWindow, isHTMLElement } from '@ui/owner-window';

type Capability = 'text' | 'image';
export type ClipboardStatus = 'copied' | 'retry' | 'refused' | 'failed';

export const useClipboardRefusal = create<Record<Capability, boolean>>()(() => ({
  text: false,
  image: false,
}));

export class ClipboardError extends Error {
  constructor(
    readonly kind: 'retry' | 'refused',
    cause?: unknown
  ) {
    super(cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : kind);
  }
}

/** The clipboard of the window the reader acts in */
export function clipboardApi(): Clipboard | undefined {
  return (focusedWindow().navigator as Navigator | undefined)?.clipboard;
}

function policyDenied(): boolean {
  const doc = focusedWindow().document as Document & {
    permissionsPolicy?: { allowsFeature(name: string): boolean };
    featurePolicy?: { allowsFeature(name: string): boolean };
  };
  return (doc.permissionsPolicy ?? doc.featurePolicy)?.allowsFeature('clipboard-write') === false;
}

export function canWriteClipboard(capability: Capability): boolean {
  if (policyDenied()) return false;
  return capability === 'text'
    ? typeof clipboardApi()?.writeText === 'function' || typeof document.execCommand === 'function'
    : typeof clipboardApi()?.write === 'function' &&
        typeof ClipboardItem === 'function' &&
        ClipboardItem.supports?.('image/png') !== false;
}

/** Start the browser write in the original gesture, even if its payload is still being prepared. */
export async function writeClipboard(
  capability: Capability,
  write: () => Promise<void>,
  payload?: Promise<unknown>
): Promise<void> {
  const refuse = (cause?: unknown) => {
    useClipboardRefusal.setState({ [capability]: true });
    return new ClipboardError('refused', cause);
  };
  if (useClipboardRefusal.getState()[capability] || policyDenied()) throw refuse();

  const win = focusedWindow();
  const active = win.navigator.userActivation?.isActive;
  const focused = win.document.hasFocus();
  try {
    await write();
  } catch (error) {
    const lostGesture = !focused || active === false || !win.document.hasFocus();
    // Report the original reader or encoder failure, which the browser may wrap as permission loss.
    if (payload) await payload;
    // By its name: an error of another window isn't an instance of this one's DOMException
    const { name, message } = error as Partial<DOMException>;
    if (name === 'NotAllowedError') {
      if (lostGesture || /focus|activat|gesture|user interaction/i.test(message ?? ''))
        throw new ClipboardError('retry', error);
      throw refuse(error);
    }
    throw error;
  }
}

export function clipboardStatus(error: unknown): Exclude<ClipboardStatus, 'copied'> {
  return error instanceof ClipboardError ? error.kind : 'failed';
}

function legacyCopy(text: string): boolean {
  const doc = focusedWindow().document;
  if (typeof doc.execCommand !== 'function') return false;
  const active = doc.activeElement;
  const selection = doc.getSelection();
  const ranges = selection
    ? Array.from({ length: selection.rangeCount }, (_, index) =>
        selection.getRangeAt(index).cloneRange()
      )
    : [];
  const field = doc.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.style.cssText = 'position:fixed;left:-9999px;top:0';
  doc.body.append(field);
  try {
    field.focus({ preventScroll: true });
    field.select();
    return doc.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    if (isHTMLElement(active)) active.focus({ preventScroll: true });
    if (ranges.length && selection) {
      selection.removeAllRanges();
      for (const range of ranges) selection.addRange(range);
    }
  }
}

export async function writeTextClipboard(text: string | Promise<string>): Promise<ClipboardStatus> {
  const immediate = typeof text === 'string';
  let usedLegacy = false;
  try {
    await writeClipboard(
      'text',
      async () => {
        const api = clipboardApi();
        if (
          !api ||
          (immediate ? !api.writeText : !api.write || typeof ClipboardItem !== 'function')
        ) {
          usedLegacy = true;
          if (legacyCopy(immediate ? text : await text)) return;
          throw new Error('Text clipboard is unavailable');
        }
        if (immediate) return api.writeText(text);
        const blob = text.then(value => new Blob([value], { type: 'text/plain' }));
        void blob.catch(() => undefined);
        return api.write([new ClipboardItem({ 'text/plain': blob })]);
      },
      immediate ? undefined : text
    );
    return 'copied';
  } catch (error) {
    const status = clipboardStatus(error);
    if (status === 'refused' || usedLegacy) return status;
    try {
      if (legacyCopy(immediate ? text : await text)) return 'copied';
    } catch {
      return 'failed';
    }
    return status;
  }
}
