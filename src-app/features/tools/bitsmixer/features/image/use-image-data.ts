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
      svgParts?: Uint8Array[];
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

/** One read of a value's picture, shared by the views that show it */
interface SharedRead {
  data: ImageData;
  views: Set<(data: ImageData) => void>;
  stop: () => void;
}

/** The reads under way or done, by the decoder (tests give their own) and the value */
const shared = new WeakMap<Decoder, Map<string, SharedRead>>();

type Decoder = (type: ImageType, blob: Blob, size: Dimensions | null) => Promise<Decoded>;

/**
 * Reads a value's picture: its windows in order, then its decode. Every state goes to `set`;
 * the returned function stops the reads and lets the decoded picture go
 */
function readImage(
  node: string,
  port: string | undefined,
  decode: Decoder,
  set: (data: ImageData) => void
): () => void {
  let alive = true;
  let pending: BmRequest | null = null;
  let decoded: Decoded | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const run = async () => {
    set({ state: 'reading', read: 0 });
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
            set({ state: 'empty' });
            return;
          }
          type = detectImageType(w.bytes);
          if (!type) {
            set({ state: 'notImage', head: w.bytes.slice(0, SHOWN_HEAD), size });
            return;
          }
          header = headerDimensions(type, w.bytes);
          const limit = overLimit(size, header);
          if (limit) {
            set({ state: 'over', limit, type });
            return;
          }
        }
        parts.push(w.bytes);
        read += w.bytes.byteLength;
        if (read > MAX_IMAGE_BYTES) {
          set({ state: 'over', limit: { kind: 'bytes', size: size ?? read }, type });
          return;
        }
        if (w.bytes.byteLength < IMAGE_CHUNK || (size !== null && read >= size)) break;
        set({ state: 'reading', read });
      }
    } catch (e) {
      pending = null;
      if (!alive) return;
      if (retryable(e)) {
        timer = setTimeout(() => {
          timer = null;
          if (alive) start();
        }, 50);
        return;
      }
      // Every failure ends here, in words: the engine's, else its message
      const error = errorOf(e);
      set(error ? { state: 'error', error } : { state: 'failed', message: decodeMessage(e) });
      return;
    }
    if (!type) return;
    const blob = new Blob(parts as BlobPart[], { type: IMAGE_MIME[type] });
    try {
      decoded = await decode(type, blob, type === 'svg' ? header : null);
    } catch (e) {
      if (alive) set({ state: 'decodeFailed', type, message: decodeMessage(e) });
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
      set({ state: 'over', limit, type });
      return;
    }
    const drawn = drawnSize(decoded.dims);
    set({
      state: 'ready',
      type,
      size: read,
      dims: drawn,
      ...(drawn !== decoded.dims ? { own: decoded.dims } : {}),
      picture: decoded.picture,
      original: type === 'png' ? blob : undefined,
      svgParts: type === 'svg' ? parts : undefined,
    });
  };
  const start = () => {
    run().catch((e: unknown) => {
      // The engine's start failed, or anything else the steps above didn't catch: never
      // "Reading…" for good
      if (alive) set({ state: 'failed', message: decodeMessage(e) });
    });
  };
  start();

  return () => {
    alive = false;
    if (timer) clearTimeout(timer);
    pending?.cancel();
    decoded?.release();
  };
}

/**
 * @param node the engine node whose value is shown, or null
 * @param port its output port, when not its first
 * @param valueKey the value's key: a new one reads again
 * @param decode the page's decoder (a stub in tests)
 *
 * The views of one value (a node and its sidebar tab) share its read and its decoded picture:
 * the first starts them, the last to go stops them and lets the picture go.
 */
export function useImageData(
  node: string | null,
  port: string | undefined,
  valueKey: string | undefined,
  decode: Decoder = decodeImage
): ImageData {
  const [data, setData] = useState<ImageData>({ state: 'idle' });

  useEffect(() => {
    if (!node || valueKey === undefined) {
      setData({ state: 'idle' });
      return;
    }
    let reads = shared.get(decode);
    if (!reads) shared.set(decode, (reads = new Map()));
    const key = JSON.stringify([node, port ?? '', valueKey]);
    let read = reads.get(key);
    if (!read) {
      const created: SharedRead = {
        data: { state: 'reading', read: 0 },
        views: new Set(),
        stop: () => undefined,
      };
      created.stop = readImage(node, port, decode, d => {
        created.data = d;
        for (const view of created.views) view(d);
      });
      reads.set(key, created);
      read = created;
    }
    const mine = read;
    mine.views.add(setData);
    setData(mine.data);
    return () => {
      mine.views.delete(setData);
      if (mine.views.size === 0) {
        mine.stop();
        if (reads.get(key) === mine) reads.delete(key);
      }
    };
  }, [node, port, valueKey, decode]);

  return data;
}
