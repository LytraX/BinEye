/**
 * The Image view's picture (UI.md, "The Image view"): the value read from the engine in 1 MiB
 * windows, in order, into a Blob, then decoded by the page: `createImageBitmap` for the raster
 * formats (a GIF's first frame), an `<img>` on a `data:` URL for an SVG, which is never put in the
 * DOM. The engine never decodes. The type comes from the first window's signature; bytes that
 * aren't an image, or past the view's limits (64 MiB, 100 megapixels), stop the reads there; an
 * SVG sized by its viewBox alone isn't held to the pixel limit, and is drawn no larger than it.
 * A new value (its key) starts again. A list's item is read from its range in the list value, as
 * if it were the whole value.
 *
 * An `image` value has no file to decode: the engine makes the picture drawn whole (at most 2,048
 * pixels a side: the picture itself up to that size), and gives a larger one's own pixels in tiles.
 *
 * While a changed value is read, its last picture stays: trying one width after another doesn't blink.
 */
import { useEffect, useRef, useState } from 'react';
import { errorInfoOf, isRetryable } from '@shared/tools/bitsmixer/client/errors';
import type { BmErrorInfo, BmRequest } from '@shared/tools/bitsmixer/client/types';
import { blobToBase64 } from '@utils/filesystem';
import { pictureReading, pictureView } from '@/bitsmixer/engine/frame-pace';
import { useViewClient, type ViewClient } from '@/bitsmixer/features/secrets/view-shows';
import { windowValueKey } from '@/bitsmixer/engine/value-keys';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { engineScope } from '@/bitsmixer/stores/open-chain';
import { imageOpId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { readImageInfo, readParts } from '@shared/tools/bitsmixer/image-read';
import {
  FIT_SIDE,
  IMAGE_TRAILER,
  readImageTrailer,
  type ImageInfo,
} from '@shared/tools/bitsmixer/image-value';
import type { ChannelSet } from '@shared/domain/channels';
import { ChannelPicture } from './image-channels';
import { ImageTiles, pixelBitmap, type TileRange } from './image-tiles';
import { PixelReader } from './pixel-reader';
import {
  detectImageType,
  drawnSize,
  headerDimensions,
  IMAGE_CHUNK,
  IMAGE_MIME,
  MAX_IMAGE_BYTES,
  overLimit,
  SHOWN_HEAD,
  type Dimensions,
  type ImageLimit,
  type ImageType,
} from '@shared/tools/bitsmixer/image-model';

export { IMAGE_CHUNK };

/** A list item's range in the list value: what's read in place of the whole value */
export interface ImageRange {
  offset: number;
  length: number;
}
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
  | FilePicture
  | PixelPicture;

/** An image file's picture */
export interface FilePicture {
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
  info?: undefined;
}

/** An `image` value's picture */
export interface PixelPicture {
  state: 'ready';
  info: ImageInfo;
  dims: Dimensions;
  picture: CanvasImageSource;
  /** The same with only these channels on */
  switched: (set: ChannelSet) => CanvasImageSource;
  /** Its own pixels, when `picture` is a smaller one */
  tiles?: ImageTiles;
  /** The numbers its pixels store */
  numbers: PixelReader;
  /** Every pixel's alpha is 0, by the exact pixels */
  clear: boolean;
  /** The PNG the engine writes of it */
  png: () => Promise<Blob>;
}

const IDLE: ImageData = { state: 'idle' };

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
  const load = async (src: string) => {
    const img = new Image();
    img.decoding = 'async';
    img.src = src;
    await img.decode();
    return img;
  };
  // Not a `blob:` URL: an SVG with a `foreignObject` from one taints the canvas it's drawn on, and
  // the view then can't be copied or exported
  const url = `data:${IMAGE_MIME.svg};base64,${await blobToBase64(blob)}`;
  const img = await load(url);
  if (size) return { dims: size, picture: img, release: () => undefined };
  const dims =
    img.naturalWidth > 0 && img.naturalHeight > 0
      ? { width: img.naturalWidth, height: img.naturalHeight }
      : SVG_DEFAULT;
  // A canvas draws an SVG without a size as large as the canvas itself is: one with the size the
  // view uses holds it
  const { width, height } = dims;
  const held =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
    `<image width="${width}" height="${height}" href="${url}"/></svg>`;
  const picture = await load(`data:${IMAGE_MIME.svg};base64,${btoa(held)}`);
  return { dims, picture, release: () => undefined };
}

/** The browser's words for a failed decode, when it gives any */
export function decodeMessage(e: unknown): string | null {
  if (e instanceof Error && e.message.trim()) return e.message.trim();
  if (typeof e === 'string' && e.trim()) return e.trim();
  return null;
}

/** One read of a value's picture, shared by the views that show it */
interface SharedRead {
  data: ImageData;
  /** The views of the value as it is now */
  views: Set<(data: ImageData) => void>;
  /** These, and the views that still show it while its next value is read */
  users: number;
  stop: () => void;
}

/** The longest that a large picture waits for the tiles in sight, in ms */
const TILES_WAIT = 300;

/** The reads under way or done, by the decoder (tests give their own) and the value */
const shared = new WeakMap<Decoder, Map<string, SharedRead>>();

const pixelsOf = (read: SharedRead | undefined) =>
  read?.data.state === 'ready' && read.data.info ? read.data : undefined;

/** While the node gives another picture, nothing of it may come into this one */
function pause(read: SharedRead, paused: boolean) {
  const picture = pixelsOf(read);
  picture?.tiles?.pause(paused);
  picture?.numbers.pause(paused);
}

type Decoder = (type: ImageType, blob: Blob, size: Dimensions | null) => Promise<Decoded>;

/**
 * Reads a value's picture: its windows in order, then its decode. Every state goes to `set`;
 * the returned function stops the reads and lets the decoded picture go
 */
function readImage(
  ensureClient: ViewClient,
  node: string,
  port: string | undefined,
  range: ImageRange | null,
  decode: Decoder,
  tell: (data: ImageData) => void
): () => void {
  const over = pictureReading(engineScope().prefix + node);
  const set = (data: ImageData) => {
    if (data.state !== 'reading') over();
    tell(data);
  };
  let alive = true;
  let pending: BmRequest | null = null;
  let decoded: Decoded | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const run = async () => {
    set({ state: 'reading', read: 0 });
    const client = await ensureClient();
    const parts: Uint8Array[] = [];
    let read = 0;
    let size: number | null = null;
    let type: ImageType | null = null;
    let header: Dimensions | null = null;
    if (range?.length === 0) {
      set({ state: 'empty' });
      return;
    }
    try {
      for (;;) {
        const asked = range ? Math.min(IMAGE_CHUNK, range.length - read) : IMAGE_CHUNK;
        const at = (range?.offset ?? 0) + read;
        pending = client.request(node, port, at, asked, { priority: PRIORITY });
        const w = await pending.result;
        pending = null;
        if (!alive) return;
        size = range ? range.length : (w.size ?? size);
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
        if (w.bytes.byteLength < asked || (size !== null && read >= size)) break;
        set({ state: 'reading', read });
      }
    } catch (e) {
      pending = null;
      if (!alive) return;
      if (isRetryable(e)) {
        timer = setTimeout(() => {
          timer = null;
          if (alive) start();
        }, 50);
        return;
      }
      // Every failure ends here, in words: the engine's, else its message
      const error = errorInfoOf(e);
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
    over();
    if (timer) clearTimeout(timer);
    pending?.cancel();
    decoded?.release();
  };
}

/** Whether no pixel of these RGBA rows lets anything through */
function opaque(rgba: Uint8Array, { width, height }: Dimensions): boolean {
  for (let at = 3, end = width * height * 4; at < end; at += 4) if (rgba[at] !== 255) return false;
  return true;
}

/** Reads the picture of an `image` value: its facts, then the picture drawn whole */
function readPixels(
  ensureClient: ViewClient,
  node: string,
  port: string,
  /** The parts of the last picture in sight */
  inSight: readonly TileRange[],
  tell: (data: ImageData) => void
): () => void {
  const set = (data: ImageData) => {
    if (data.state !== 'reading') over();
    tell(data);
  };
  const stop = new AbortController();
  const over = pictureReading(engineScope().prefix + node);
  let picture: ChannelPicture | null = null;
  let tiles: ImageTiles | undefined;
  let numbers: PixelReader | undefined;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const run = async () => {
    set({ state: 'reading', read: 0 });
    const client = await ensureClient();
    const options = { priority: PRIORITY, signal: stop.signal };
    try {
      const info = await readImageInfo(client, node, port, options);
      if (stop.signal.aborted) return;
      const fitOutput = async (output: 'out' | 'plain') => {
        const parts = await readParts(client, imageOpId('fit', node, port), output, options);
        return new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer());
      };
      const bytes = await fitOutput('out');
      const drawn = readImageTrailer(bytes.subarray(-IMAGE_TRAILER));
      if (!info || !drawn) {
        set({ state: 'error', error: { key: 'engine.errors.ioError', values: {} } });
        return;
      }
      const large = Math.max(info.width, info.height) > FIT_SIDE;
      // Averaged by how opaque each pixel is, the colours aren't those the picture has without alpha
      const plain = large && !opaque(bytes, drawn) ? await fitOutput('plain') : null;
      const bitmap = await pixelBitmap(bytes, drawn.width, drawn.height);
      if (stop.signal.aborted) {
        bitmap.close();
        return;
      }
      const made = new ChannelPicture(bitmap, bytes, plain?.length ? plain : null);
      picture = made;
      if (large) {
        tiles = new ImageTiles(client, imageOpId('tiles', node, port), info);
        // At 1:1 the last picture is sharp: this one's exact pixels come with it
        if (inSight.length) await tiles.load(inSight, TILES_WAIT);
        if (stop.signal.aborted) return;
      }
      numbers = new PixelReader(
        client,
        { node, port },
        { node: imageOpId('pixels', node, port), port: 'out' },
        info
      );
      set({
        state: 'ready',
        info,
        dims: { width: info.width, height: info.height },
        picture: bitmap,
        switched: set => made.drawn(set),
        tiles,
        numbers,
        clear: drawn.clear,
        png: async () => {
          const png = await readParts(client, imageOpId('png', node, port), 'out');
          return new Blob(png as BlobPart[], { type: 'image/png' });
        },
      });
    } catch (e) {
      if (stop.signal.aborted) return;
      if (isRetryable(e)) {
        timer = setTimeout(start, 50);
        return;
      }
      const error = errorInfoOf(e);
      set(error ? { state: 'error', error } : { state: 'failed', message: decodeMessage(e) });
    }
  };
  const start = () => {
    run().catch((e: unknown) => {
      if (!stop.signal.aborted) set({ state: 'failed', message: decodeMessage(e) });
    });
  };
  start();

  return () => {
    over();
    if (timer) clearTimeout(timer);
    stop.abort();
    tiles?.stop();
    numbers?.stop();
    picture?.close();
  };
}

/**
 * @param node the engine node whose value is shown, or null
 * @param port its output port, when not its first
 * @param valueKey the value's key: a new one reads again
 * @param decode the page's decoder (a stub in tests)
 * @param range a list item's range: only those bytes are read, as the value
 * @param pixels the value is an `image`: the port that gives it (its first output's, too)
 * @param place what the view shows, whatever its value: while that changes, the picture it had
 *   stays until the next one is ready, or there's something to say. Null: nothing stays
 *
 * The views of one value (a node and its sidebar tab) share its read and its decoded picture:
 * the first starts them, the last to go stops them and lets the picture go.
 *
 * `isKept`: the picture is the last value's, and the one of today isn't ready
 */
export function useKeptImageData(
  node: string | null,
  port: string | undefined,
  valueKey: string | undefined,
  decode: Decoder = decodeImage,
  range: ImageRange | null = null,
  pixels: string | null = null,
  place: string | null = null
): { data: ImageData; isKept: boolean } {
  const ensureClient = useViewClient();
  const [shown, setShown] = useState<{ place: string | null; of?: string; data: ImageData }>({
    place,
    data: IDLE,
  });
  /** The last value's picture, shown while the next one is read */
  const last = useRef<{ place: string; read: SharedRead; letGo: () => void } | null>(null);
  // The range by its numbers: a new object for the same item reads nothing again
  const offset = range?.offset ?? null;
  const length = range?.length ?? null;

  useEffect(() => {
    const item = offset !== null && length !== null ? { offset, length } : null;
    const show = (data: ImageData) => {
      if (last.current?.place === place && (data.state === 'idle' || data.state === 'reading'))
        return;
      setShown({ place, of: node ? valueKey : undefined, data });
      last.current?.letGo();
      last.current = null;
    };
    if (!node || valueKey === undefined) {
      show(IDLE);
      return;
    }
    let reads = shared.get(decode);
    if (!reads) shared.set(decode, (reads = new Map()));
    const keyNow = () => windowValueKey(useEngineStore.getState().keys, node);
    const asked = keyNow();
    const gone = pictureView(engineScope().prefix + node, () => keyNow() !== asked);
    const key = JSON.stringify([node, port ?? '', valueKey, offset, length, pixels]);
    let read = reads.get(key);
    if (!read) {
      const created: SharedRead = {
        data: { state: 'reading', read: 0 },
        views: new Set(),
        users: 0,
        stop: () => undefined,
      };
      const set = (d: ImageData) => {
        created.data = d;
        for (const view of created.views) view(d);
      };
      created.stop = pixels
        ? readPixels(
            ensureClient,
            node,
            pixels,
            pixelsOf(last.current?.read)?.tiles?.ranges ?? [],
            set
          )
        : readImage(ensureClient, node, port, item, decode, set);
      reads.set(key, created);
      read = created;
    }
    const mine = read;
    mine.views.add(show);
    mine.users++;
    pause(mine, false);
    show(mine.data);
    return () => {
      gone();
      mine.views.delete(show);
      const letGo = () => {
        if (--mine.users > 0) return;
        mine.stop();
        if (reads.get(key) === mine) reads.delete(key);
      };
      if (mine.data.state !== 'ready' || place === null) {
        letGo();
        return;
      }
      if (mine.views.size === 0) pause(mine, true);
      last.current = { place, read: mine, letGo };
    };
  }, [node, port, valueKey, decode, offset, length, pixels, place, ensureClient]);

  // After the effect above, whose picture it lets go. A view hidden with its page keeps its state,
  // and is drawn again before it reads again: it mustn't hold a picture let go
  useEffect(
    () => () => {
      last.current?.letGo();
      last.current = null;
      setShown({ place: null, data: IDLE });
    },
    []
  );

  const data = shown.place === place ? shown.data : IDLE;
  return { data, isKept: data.state === 'ready' && (!node || shown.of !== valueKey) };
}

/** What `useKeptImageData` shows, whichever value's it is */
export const useImageData = (...of: Parameters<typeof useKeptImageData>): ImageData =>
  useKeptImageData(...of).data;
