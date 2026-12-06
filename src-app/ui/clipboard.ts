/**
 * WebView2, WebKitGTK, WKWebView, the VS Code webview and the browser all use `navigator.clipboard`:
 * the hosts supply no clipboard bridge. Text can also use the page's legacy Copy command.
 */
import { create } from 'zustand';
import { useCallback, useEffect, useRef, useState } from 'react';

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

function policyDenied(): boolean {
  const doc = document as Document & {
    permissionsPolicy?: { allowsFeature(name: string): boolean };
    featurePolicy?: { allowsFeature(name: string): boolean };
  };
  return (doc.permissionsPolicy ?? doc.featurePolicy)?.allowsFeature('clipboard-write') === false;
}

export function canWriteClipboard(capability: Capability): boolean {
  if (policyDenied()) return false;
  return capability === 'text'
    ? typeof navigator.clipboard?.writeText === 'function' ||
        typeof document.execCommand === 'function'
    : typeof navigator.clipboard?.write === 'function' &&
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

  const active = navigator.userActivation?.isActive;
  const focused = document.hasFocus();
  try {
    await write();
  } catch (error) {
    const lostGesture = !focused || active === false || !document.hasFocus();
    // Report the original reader or encoder failure, which the browser may wrap as permission loss.
    if (payload) await payload;
    if (error instanceof DOMException && error.name === 'NotAllowedError') {
      if (lostGesture || /focus|activat|gesture|user interaction/i.test(error.message))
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
  if (typeof document.execCommand !== 'function') return false;
  const active = document.activeElement;
  const selection = document.getSelection();
  const ranges = selection
    ? Array.from({ length: selection.rangeCount }, (_, index) =>
        selection.getRangeAt(index).cloneRange()
      )
    : [];
  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.style.cssText = 'position:fixed;left:-9999px;top:0';
  document.body.append(field);
  try {
    field.focus({ preventScroll: true });
    field.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    if (active instanceof HTMLElement) active.focus({ preventScroll: true });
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
        const api = navigator.clipboard;
        if (immediate ? !api?.writeText : !api?.write || typeof ClipboardItem !== 'function') {
          usedLegacy = true;
          if (legacyCopy(immediate ? text : await text)) return;
          if (!immediate) throw new ClipboardError('retry');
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

/** Feedback belongs to the control that attempted the copy, for as long as its note is visible. */
export function useClipboardNote() {
  const [feedback, setFeedback] = useState<{ message: string; copied: boolean } | null>(null);
  const timeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const note = useCallback((message: string, copied: boolean) => {
    if (timeout.current !== null) clearTimeout(timeout.current);
    setFeedback({ message, copied });
    timeout.current = setTimeout(() => setFeedback(null), copied ? 1200 : 2500);
  }, []);
  const cancel = useCallback(() => {
    if (timeout.current !== null) clearTimeout(timeout.current);
  }, []);
  const clear = useCallback(() => {
    cancel();
    setFeedback(null);
  }, [cancel]);
  useEffect(() => cancel, [cancel]);
  return { feedback, note, clear };
}
