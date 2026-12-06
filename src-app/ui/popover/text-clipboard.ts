import { create } from 'zustand';

export const useTextClipboard = create<{ unavailable: boolean }>()(() => ({ unavailable: false }));

export type TextWrite = 'copied' | 'retry' | 'refused' | 'failed';

export async function writeTextClipboard(text: string | Promise<string>): Promise<TextWrite> {
  const { clipboard, userActivation } = navigator;
  const policy = document as Document & {
    permissionsPolicy?: { allowsFeature(name: string): boolean };
    featurePolicy?: { allowsFeature(name: string): boolean };
  };
  const refuse = () => {
    useTextClipboard.setState({ unavailable: true });
    return 'refused' as const;
  };
  if (
    useTextClipboard.getState().unavailable ||
    !clipboard ||
    (policy.permissionsPolicy ?? policy.featurePolicy)?.allowsFeature('clipboard-write') === false
  )
    return refuse();

  const active = userActivation?.isActive;
  const focused = document.hasFocus();
  try {
    if (typeof text === 'string') {
      if (typeof clipboard.writeText !== 'function') return refuse();
      await clipboard.writeText(text);
    } else {
      // Start the write in the original gesture while the record is still being read.
      if (typeof clipboard.write !== 'function' || typeof ClipboardItem !== 'function')
        return 'retry';
      const blob = text.then(value => new Blob([value], { type: 'text/plain' }));
      void blob.catch(() => undefined);
      await clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
    }
    return 'copied';
  } catch (error) {
    // A rejected payload is a read/format error, even if the browser reports NotAllowedError.
    if (typeof text !== 'string') {
      try {
        await text;
      } catch {
        return 'failed';
      }
    }
    if (error instanceof DOMException) {
      if (
        error.name === 'NotAllowedError' &&
        (!focused || active === false || /focus|activat|gesture/i.test(error.message))
      )
        return 'retry';
      if (['NotAllowedError', 'SecurityError', 'NotSupportedError'].includes(error.name))
        return refuse();
    }
    return 'failed';
  }
}
