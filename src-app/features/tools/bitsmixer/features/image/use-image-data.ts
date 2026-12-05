/**
 * The Image view's picture (UI.md, "The Image view"): the value read from the engine in 1 MiB
 * windows, in order, into a Blob, then decoded by the page: `createImageBitmap` for the raster
 * formats (a GIF's first frame), an `<img>` on a `blob:` URL for an SVG, which is never put in the
 * DOM. The engine never decodes. The type comes from the first window's signature; bytes that
 * aren't an image, or past the view's limits (64 MiB, 100 megapixels), stop the reads there; an
 * SVG sized by its viewBox alone isn't held to the pixel limit, and is drawn no larger than it.
 * A new value (its key) starts again.
 */
import { useEffect, useState } from 'react';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { BmErrorInfo, BmRequest } from '@shared/tools/bitsmixer/client/types';
import { runtime } from '@/bitsmixer/engine/runtime';
import {
  detectImageType,
  drawnSize,
  headerDimensions,
  IMAGE_MIME,
  MAX_IMAGE_BYTES,
  overLimit,
  SHOWN_HEAD,
  type Dimensions,
  type ImageLimit,
  type ImageType,
} from './image-model';

/** The bytes one request reads */
export const IMAGE_CHUNK = 1024 * 1024;
const PRIORITY = 4;

export type ImageData =
  | { state: 'idle' }
  | { state: 'reading'; read: number }
  | { state: 'notImage'; head: Uint8Array; size: number | null }
  | { state: 'empty' }
  | { state: 'over'; limit: ImageLimit; type: ImageType | null }
  | { state: 'decodeFailed'; type: ImageType; message: string | null }
  | { state: 'error'; error: BmErrorInfo }
  /** A failure the engine gave no words for: its message, or null */
  | { state: 'failed'; message: string | null }
  | {
      state: 'ready';
      type: ImageType;
      size: number;
      /** The size it's drawn at */
      dims: Dimensions;
      /** An SVG sized by its viewBox alone and drawn smaller: its own size */
      own?: Dimensions;
      picture: CanvasImageSource;
      /** The original encoding for formats copied without re-encoding */
      original?: Blob;
      svgText?: string;
    };

/** An SVG drawn with no size of its own: the size an `<img>` takes for one */
const SVG_DEFAULT: Dimensions = { width: 300, height: 150 };

/** A decoded picture and what lets it go */
export interface Decoded {
  dims: Dimensions;
  picture: CanvasImageSource;
  release(): void;
}

/**
 * Decodes a picture in the page: a bitmap, or an SVG as an image (never inlined). `size` is the
 * size the SVG's own text gives (its width and height, or its viewBox): an `<img>` of an SVG with
 * only a viewBox reports 300 × 150 or nothing, so the text's size is the one drawn
 */
export async function decodeImage(
  type: ImageType,
  blob: Blob,
  size: Dimensions | null = null
): Promise<Decoded> {
  if (type !== 'svg') {
    const bitmap = await createImageBitmap(blob);
    return {
      dims: { width: bitmap.width, height: bitmap.height },
      picture: bitmap,
      release: () => bitmap.close(),
    };
  }
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  try {
    await img.decode();
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
  const dims =
    size ??
    (img.naturalWidth > 0 && img.naturalHeight > 0
      ? { width: img.naturalWidth, height: img.naturalHeight }
      : SVG_DEFAULT);
  return { dims, picture: img, release: () => URL.revokeObjectURL(url) };
}

/** The browser's words for a failed decode, when it gives any */
export function decodeMessage(e: unknown): string | null {
  if (e instanceof Error && e.message.trim()) return e.message.trim();
  if (typeof e === 'string' && e.trim()) return e.trim();
  return null;
}

function errorOf(e: unknown): BmErrorInfo | null {
  if (e instanceof BmError && e.key) return { key: e.key, values: e.values ?? {}, node: e.node };
  return null;
}

function retryable(e: unknown): boolean {
  return e instanceof BmError && (e.code === 'engine-gone' || e.code === 'stale');
}

/**
 * @param node the engine node whose value is shown, or null
 * @param port its output port, when not its first
 * @param valueKey the value's key: a new one reads again
 * @param decode the page's decoder (a stub in tests)
 */
export function useImageData(
  node: string | null,
  port: string | undefined,
  valueKey: string | undefined,
  decode: (type: ImageType, blob: Blob, size: Dimensions | null) => Promise<Decoded> = decodeImage
): ImageData {
  const [data, setData] = useState<ImageData>({ state: 'idle' });
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!node || valueKey === undefined) {
      setData({ state: 'idle' });
      return;
    }
    let alive = true;
    let pending: BmRequest | null = null;
    let decoded: Decoded | null = null;
    setData({ state: 'reading', read: 0 });

    (async () => {
      const client = await runtime.ensureClient();
      const parts: Uint8Array[] = [];
      let read = 0;
      let size: number | null = null;
      let type: ImageType | null = null;
      let header: Dimensions | null = null;
      try {
        for (;;) {
          pending = client.request(node, port, read, IMAGE_CHUNK, { priority: PRIORITY });
          const w = await pending.result;
          pending = null;
          if (!alive) return;
          size = w.size ?? size;
          if (read === 0) {
            if (w.bytes.byteLength === 0) {
              setData({ state: 'empty' });
              return;
            }
            type = detectImageType(w.bytes);
            if (!type) {
              setData({ state: 'notImage', head: w.bytes.slice(0, SHOWN_HEAD), size });
              return;
            }
            header = headerDimensions(type, w.bytes);
            const limit = overLimit(size, header);
            if (limit) {
              setData({ state: 'over', limit, type });
              return;
            }
          }
          parts.push(w.bytes);
          read += w.bytes.byteLength;
          if (read > MAX_IMAGE_BYTES) {
            setData({ state: 'over', limit: { kind: 'bytes', size: size ?? read }, type });
            return;
          }
          if (w.bytes.byteLength < IMAGE_CHUNK || (size !== null && read >= size)) break;
          setData({ state: 'reading', read });
        }
      } catch (e) {
        pending = null;
        if (!alive) return;
        if (retryable(e)) {
          setTimeout(() => alive && setRetry(n => n + 1), 50);
          return;
        }
        // Every failure ends here, in words: the engine's, else its message
        const error = errorOf(e);
        setData(error ? { state: 'error', error } : { state: 'failed', message: decodeMessage(e) });
        return;
      }
      if (!type) return;
      const blob = new Blob(parts as BlobPart[], { type: IMAGE_MIME[type] });
      try {
        decoded = await decode(type, blob, type === 'svg' ? header : null);
      } catch (e) {
        if (alive) setData({ state: 'decodeFailed', type, message: decodeMessage(e) });
        return;
      }
      if (!alive) {
        decoded.release();
        decoded = null;
        return;
      }
      const limit = overLimit(null, decoded.dims);
      if (limit) {
        decoded.release();
        decoded = null;
        setData({ state: 'over', limit, type });
        return;
      }
      const drawn = drawnSize(decoded.dims);
      let svgText: string | undefined;
      if (type === 'svg') {
        const decoder = new TextDecoder();
        svgText =
          parts.map(part => decoder.decode(part, { stream: true })).join('') + decoder.decode();
      }
      setData({
        state: 'ready',
        type,
        size: read,
        dims: drawn,
        ...(drawn !== decoded.dims ? { own: decoded.dims } : {}),
        picture: decoded.picture,
        original: type === 'png' || type === 'svg' ? blob : undefined,
        svgText,
      });
    })().catch((e: unknown) => {
      // The engine's start failed, or anything else the steps above didn't catch: never
      // "Reading…" for good
      if (alive) setData({ state: 'failed', message: decodeMessage(e) });
    });

    return () => {
      alive = false;
      pending?.cancel();
      decoded?.release();
    };
  }, [node, port, valueKey, retry, decode]);

  return data;
}
