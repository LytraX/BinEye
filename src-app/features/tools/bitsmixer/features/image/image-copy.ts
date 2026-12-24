import type { FilePicture, ImageData } from './use-image-data';
import {
  canWriteClipboard,
  clipboardApi,
  useClipboardRefusal,
  writeClipboard,
} from '@ui/clipboard';

type Picture = Extract<ImageData, { state: 'ready' }>;

// Bound the extra RGBA canvas to about 64 MiB. Encoding a canvas this size can take a second.
export const MAX_COPY_PIXELS = 4096 * 4096;

export class ImageCopyError extends Error {
  constructor(
    readonly kind: 'encode',
    cause: unknown
  ) {
    super(cause instanceof Error ? cause.message : String(cause));
  }
}

export function canWriteImage(): boolean {
  return canWriteClipboard('image');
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
  if (data.info) return null;
  if (
    !(data.type === 'png' && data.original) &&
    (data.own || data.dims.width * data.dims.height > MAX_COPY_PIXELS)
  )
    return reasons.tooLarge;
  return null;
}

async function renderPng(image: FilePicture): Promise<Blob> {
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
  const png = image.info
    ? image.png()
    : (image.type === 'png' && image.original) || Promise.resolve().then(() => renderPng(image));
  const types: Record<string, Blob | Promise<Blob>> = { 'image/png': png };
  if (!image.info && image.svgParts && !useClipboardRefusal.getState().text)
    types['text/plain'] = new Blob(image.svgParts as BlobPart[], { type: 'text/plain' });
  const pending = Promise.resolve(png);
  void pending.catch(() => undefined);
  await writeClipboard(
    'image',
    () => {
      const api = clipboardApi();
      if (!api) throw new Error('Image clipboard is unavailable');
      return api.write([new ClipboardItem(types)]);
    },
    pending
  );
}
