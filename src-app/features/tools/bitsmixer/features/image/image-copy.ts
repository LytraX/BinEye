import type { ImageData } from './use-image-data';
import { create } from 'zustand';

type Picture = Extract<ImageData, { state: 'ready' }>;

interface ClipboardPolicy {
  allowsFeature(feature: string): boolean;
}

// Bound the extra RGBA canvas to about 64 MiB. Encoding a canvas this size can take a second.
export const MAX_COPY_PIXELS = 4096 * 4096;
export const useImageClipboardRefusal = create<{ refused: boolean }>()(() => ({ refused: false }));

export class ImageCopyError extends Error {
  constructor(
    readonly kind: 'encode' | 'retry' | 'refused',
    cause: unknown
  ) {
    super(cause instanceof Error ? cause.message : String(cause));
  }
}

export function canWriteImage(): boolean {
  if (typeof navigator.clipboard?.write !== 'function' || typeof ClipboardItem !== 'function')
    return false;
  if (ClipboardItem.supports?.('image/png') === false) return false;
  const doc = document as Document & {
    permissionsPolicy?: ClipboardPolicy;
    featurePolicy?: ClipboardPolicy;
  };
  return (doc.permissionsPolicy ?? doc.featurePolicy)?.allowsFeature('clipboard-write') ?? true;
}

export function imageCopyBlock(
  data: ImageData,
  empty: string | null,
  supported: boolean,
  reasons: { unavailable: string; tooLarge: string; loading: string }
): string | null {
  if (empty !== null) return empty;
  if (data.state !== 'ready') return reasons.loading;
  if (!supported) return reasons.unavailable;
  if (
    !(data.type === 'png' && data.original) &&
    (data.own || data.dims.width * data.dims.height > MAX_COPY_PIXELS)
  )
    return reasons.tooLarge;
  return null;
}

async function renderPng(image: Picture): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = image.dims.width;
  canvas.height = image.dims.height;
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas is unavailable');
    context.drawImage(image.picture, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => {
      canvas.toBlob(png => {
        if (png) resolve(png);
        else reject(new Error('PNG encoding failed'));
      }, 'image/png');
    });
  } catch (error) {
    throw new ImageCopyError('encode', error);
  } finally {
    canvas.width = canvas.height = 0;
  }
}

export function svgText(parts: readonly Uint8Array[]): string {
  const decoder = new TextDecoder();
  return parts.map(part => decoder.decode(part, { stream: true })).join('') + decoder.decode();
}

export async function writeImage(image: Picture): Promise<void> {
  const original = image.type === 'png' && image.original;
  let start: () => void = () => undefined;
  let encoding = false;
  let declined = false;
  const png =
    original ||
    new Promise<Blob>((resolve, reject) => {
      start = () => {
        if (declined) return;
        encoding = true;
        void renderPng(image).then(resolve, reject);
      };
    });
  const encodingError = Promise.resolve(png).then(
    () => null,
    (error: unknown) => error
  );
  const types: Record<string, Blob | Promise<Blob>> = { 'image/png': png };
  if (image.svgParts)
    types['text/plain'] = new Blob(image.svgParts as BlobPart[], { type: 'text/plain' });
  const active = navigator.userActivation?.isActive;
  const focused = document.hasFocus();
  // The write starts in the click. An immediate refusal can stop the canvas work.
  try {
    const write = navigator.clipboard.write([new ClipboardItem(types)]).catch((error: unknown) => {
      declined = true;
      throw error;
    });
    queueMicrotask(start);
    await write;
  } catch (error) {
    const failed = encoding ? await encodingError : null;
    if (failed instanceof ImageCopyError) throw failed;
    if (error instanceof DOMException) {
      if (
        error.name === 'NotAllowedError' &&
        (!focused || active === false || /focus|activat|gesture/i.test(error.message))
      )
        throw new ImageCopyError('retry', error);
      if (
        !encoding &&
        ['NotAllowedError', 'SecurityError', 'NotSupportedError'].includes(error.name)
      ) {
        useImageClipboardRefusal.setState({ refused: true });
        throw new ImageCopyError('refused', error);
      }
    }
    throw error;
  }
}
