import type { ImageData } from './use-image-data';
import { create } from 'zustand';

type Picture = Extract<ImageData, { state: 'ready' }>;

interface ClipboardPolicy {
  allowsFeature(feature: string): boolean;
}

export const useImageClipboardRefusal = create<{ refused: boolean }>()(() => ({ refused: false }));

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
  if (data.own) return reasons.tooLarge;
  return supported ? null : reasons.unavailable;
}

function renderPng(image: Picture): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = image.dims.width;
  canvas.height = image.dims.height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is unavailable');
  context.drawImage(image.picture, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => {
    canvas.toBlob(png => {
      // The encoding has finished, so the pixels can go even if the clipboard is still busy.
      canvas.width = canvas.height = 0;
      if (png) resolve(png);
      else reject(new Error('PNG encoding failed'));
    }, 'image/png');
  });
}

export async function writeImage(image: Picture): Promise<void> {
  const png = image.type === 'png' && image.original ? image.original : renderPng(image);
  const types: Record<string, Blob | Promise<Blob>> = { 'image/png': png };
  if (image.type === 'svg' && image.svgText !== undefined)
    types['text/plain'] = new Blob([image.svgText], { type: 'text/plain' });
  // WebKit requires write itself inside the click. The item can wait for the encoding.
  try {
    await navigator.clipboard.write([new ClipboardItem(types)]);
  } finally {
    // A host can refuse before it observes the encoder's promise.
    if (png instanceof Promise) void png.catch(() => undefined);
  }
}
