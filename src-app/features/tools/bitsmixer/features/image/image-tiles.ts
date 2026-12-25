/**
 * The exact pixels of a picture larger than the one its Image view draws whole: 256-pixel tiles of
 * the hidden op image.view.tiles, read as the views show them. The tiles shown last stay in memory;
 * a tile scrolled away before it came isn't read.
 */
import { isRetryable } from '@shared/tools/bitsmixer/client/errors';
import type { BmRequest } from '@shared/tools/bitsmixer/client/types';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import type { Dimensions } from '@shared/tools/bitsmixer/image-model';
import { ALL_CHANNELS, type ChannelSet } from '@shared/domain/channels';
import { TILE_BYTES, TILE_SIDE, tileOffset } from '@shared/tools/bitsmixer/image-value';
import { ChannelPicture } from './image-channels';

/**
 * What is kept, in pictures of a tile (256 KiB): 128 MiB. A tile is two of them, its pixels and its
 * bitmap, and one more for each set of channels that a view shows it with
 */
const KEPT = 512;
const NO_SETS: ReadonlySet<ChannelSet> = new Set();
/** Reads under way at once */
const AT_ONCE = 6;
/** Before a strip's reads, as what's on the screen is waited for */
const PRIORITY = 5;

/** The tiles a view shows: columns and rows, the last ones left out */
export interface TileRange {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The tiles of the part of a picture a view shows (`place`: the whole picture in the view) */
export function tilesShown(
  image: Dimensions,
  view: Dimensions,
  place: { x: number; y: number },
  scale: number
): TileRange {
  const axis = (at: number, shown: number, size: number) => {
    const first = Math.max(0, Math.floor(-at / scale / TILE_SIDE));
    const last = Math.min(Math.ceil(size / TILE_SIDE), Math.ceil((shown - at) / scale / TILE_SIDE));
    return [first, Math.max(first, last)];
  };
  const [left, right] = axis(place.x, view.width, image.width);
  const [top, bottom] = axis(place.y, view.height, image.height);
  return { left, top, right, bottom };
}

/**
 * RGBA bytes as a bitmap to draw. Its alpha is multiplied in here: a bitmap without that
 * (`premultiplyAlpha: 'none'`) is drawn too dark by Chrome where it's half transparent, when it's
 * enlarged with smoothing of high quality
 */
export function pixelBitmap(bytes: Uint8Array, width: number, height: number) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  pixels.set(bytes.subarray(0, pixels.length));
  return createImageBitmap(new ImageData(pixels, width, height), {
    premultiplyAlpha: 'premultiply',
    colorSpaceConversion: 'none',
  });
}

export class ImageTiles {
  /** By number, the one shown longest ago first */
  private readonly held = new Map<number, ChannelPicture>();
  private readonly reading = new Map<number, BmRequest>();
  /** Not asked again while they're shown: the picture under them stays */
  private readonly failed = new Set<number>();
  private readonly shown = new Map<object, { range: TileRange; channels: ChannelSet }>();
  private readonly listeners = new Set<() => void>();
  private readonly columns: number;
  private changes = 0;
  private stopped = false;
  private paused = false;

  constructor(
    private readonly client: Pick<BmClient, 'request'>,
    private readonly node: string,
    private readonly image: Dimensions
  ) {
    this.columns = Math.ceil(image.width / TILE_SIDE);
  }

  /** Counts the tiles that came: what a view draws again on */
  readonly version = () => this.changes;
  readonly subscribe = (changed: () => void) => {
    this.listeners.add(changed);
    return () => void this.listeners.delete(changed);
  };

  tile(column: number, row: number, set: ChannelSet): CanvasImageSource | undefined {
    return this.held.get(row * this.columns + column)?.drawn(set);
  }

  /** What a view shows now, with which channels on; null once it shows none */
  show(view: object, range: TileRange | null, channels: ChannelSet = ALL_CHANNELS) {
    if (range) this.shown.set(view, { range, channels });
    else this.shown.delete(view);
    this.next();
  }

  /** The parts the views show */
  get ranges(): TileRange[] {
    return Array.from(this.shown.values(), view => view.range);
  }

  /**
   * Reads nothing until it's over: the node gives another picture now, and a tile of that one
   * mustn't come into this
   */
  pause(paused: boolean) {
    this.paused = paused;
    if (paused) this.drop();
    else this.next();
  }

  /** The tiles of these parts, before a view shows the picture; at most `most` ms are waited */
  async load(ranges: readonly TileRange[], most: number): Promise<void> {
    const columns = this.columns;
    const rows = Math.ceil(this.image.height / TILE_SIDE);
    const parts = ranges.map(r => ({
      left: r.left,
      top: r.top,
      right: Math.min(r.right, columns),
      bottom: Math.min(r.bottom, rows),
    }));
    await new Promise<void>(resolve => {
      const done = () => {
        clearTimeout(timer);
        leave();
        resolve();
      };
      const timer = setTimeout(done, most);
      const look = () => {
        if ([...this.wanted().keys()].every(tile => this.held.has(tile))) done();
      };
      const leave = this.subscribe(look);
      for (const part of parts) this.shown.set(part, { range: part, channels: ALL_CHANNELS });
      this.next();
      look();
    });
    for (const part of parts) this.shown.delete(part);
  }

  stop() {
    this.stopped = true;
    this.drop();
    for (const picture of this.held.values()) picture.close();
    this.held.clear();
  }

  private drop() {
    for (const request of this.reading.values()) request.cancel();
    this.reading.clear();
  }

  /** The tiles the views show, each with the sets of channels it's drawn for apart from its bitmap */
  private wanted(): Map<number, Set<ChannelSet>> {
    const tiles = new Map<number, Set<ChannelSet>>();
    for (const { range: r, channels } of this.shown.values())
      for (let row = r.top; row < r.bottom; row++)
        for (let column = r.left; column < r.right; column++) {
          const tile = row * this.columns + column;
          const sets = tiles.get(tile) ?? new Set();
          if (channels !== ALL_CHANNELS) sets.add(channels);
          tiles.set(tile, sets);
        }
    return tiles;
  }

  private next() {
    if (this.stopped || this.paused) return;
    const wanted = this.wanted();
    for (const [tile, request] of this.reading) {
      if (wanted.has(tile)) continue;
      request.cancel();
      this.reading.delete(tile);
    }
    for (const tile of this.failed) if (!wanted.has(tile)) this.failed.delete(tile);
    for (const tile of wanted.keys()) {
      const picture = this.held.get(tile);
      if (picture) {
        this.held.delete(tile);
        this.held.set(tile, picture);
      } else if (!this.reading.has(tile) && !this.failed.has(tile) && this.reading.size < AT_ONCE)
        void this.read(tile);
    }
    let kept = this.held.size * 2;
    for (const sets of wanted.values()) kept += sets.size;
    for (const [tile, picture] of this.held) picture.keep(wanted.get(tile) ?? NO_SETS);
    for (const [tile, picture] of this.held) {
      // Those in sight are the last ones
      if (kept <= KEPT || wanted.has(tile)) break;
      picture.close();
      this.held.delete(tile);
      kept -= 2;
    }
  }

  private async read(tile: number) {
    const at = tileOffset(this.image, tile % this.columns, Math.floor(tile / this.columns));
    const request = this.client.request(this.node, 'out', at, TILE_BYTES, { priority: PRIORITY });
    this.reading.set(tile, request);
    try {
      const { bytes } = await request.result;
      const bitmap = await pixelBitmap(bytes, TILE_SIDE, TILE_SIDE);
      if (this.stopped || this.reading.get(tile) !== request) {
        bitmap.close();
        return;
      }
      this.reading.delete(tile);
      this.held.set(tile, new ChannelPicture(bitmap, bytes));
      this.changes++;
      for (const changed of this.listeners) changed();
    } catch (error) {
      if (this.stopped || this.reading.get(tile) !== request) return;
      this.reading.delete(tile);
      this.failed.add(tile);
      if (isRetryable(error))
        setTimeout(() => {
          if (this.failed.delete(tile)) this.next();
        }, 50);
    }
    this.next();
  }
}
