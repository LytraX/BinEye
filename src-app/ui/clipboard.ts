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

export function canWriteClipboard(capability: Capability): boolean {
  if (capability === 'text' && typeof window.clipboardWriteText === 'function') return true;
  const doc = document as Document & {
    permissionsPolicy?: { allowsFeature(name: string): boolean };
    featurePolicy?: { allowsFeature(name: string): boolean };
  };
  if ((doc.permissionsPolicy ?? doc.featurePolicy)?.allowsFeature('clipboard-write') === false)
    return false;
  return capability === 'text'
    ? typeof navigator.clipboard?.writeText === 'function'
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
  if (useClipboardRefusal.getState()[capability] || !canWriteClipboard(capability)) throw refuse();

  const active = navigator.userActivation?.isActive;
  const focused = document.hasFocus();
  try {
    await write();
  } catch (error) {
    // Report the original reader or encoder failure, which the browser may wrap as permission loss.
    if (payload) await payload;
    if (error instanceof ClipboardError && error.kind === 'refused') throw refuse(error);
    if (error instanceof DOMException) {
      if (
        error.name === 'NotAllowedError' &&
        (!focused ||
          active === false ||
          !document.hasFocus() ||
          /focus|activat|gesture/i.test(error.message))
      )
        throw new ClipboardError('retry', error);
      if (['NotAllowedError', 'SecurityError', 'NotSupportedError'].includes(error.name))
        throw refuse(error);
    }
    throw error;
  }
}

export function clipboardStatus(error: unknown): Exclude<ClipboardStatus, 'copied'> {
  return error instanceof ClipboardError ? error.kind : 'failed';
}

export async function writeTextClipboard(text: string | Promise<string>): Promise<ClipboardStatus> {
  try {
    const nativeWrite = window.clipboardWriteText;
    if (typeof nativeWrite === 'function') {
      await writeClipboard(
        'text',
        async () => {
          const value = typeof text === 'string' ? text : await text;
          const result = await nativeWrite.call(window, value);
          if (!result.success) throw new ClipboardError('refused', result.error);
        },
        typeof text === 'string' ? undefined : text
      );
    } else if (typeof text === 'string') {
      await writeClipboard('text', () => navigator.clipboard.writeText(text));
    } else {
      await writeClipboard(
        'text',
        () => {
          if (
            typeof navigator.clipboard.write !== 'function' ||
            typeof ClipboardItem !== 'function'
          )
            throw new ClipboardError('retry');
          const blob = text.then(value => new Blob([value], { type: 'text/plain' }));
          void blob.catch(() => undefined);
          return navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
        },
        text
      );
    }
    return 'copied';
  } catch (error) {
    return clipboardStatus(error);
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
  useEffect(
    () => () => {
      if (timeout.current !== null) clearTimeout(timeout.current);
    },
    []
  );
  return { feedback, note };
}
