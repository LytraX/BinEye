/**
 * The bytes of an `image` value's pixels, for the numbers its Image view says: read in small blocks
 * of its rows (the hidden op Pixels to bytes), one at a time however fast the pointer moves, the
 * pixel wanted last first. The blocks read last stay, so most moves read nothing.
 */
import { isRetryable } from '@shared/tools/bitsmixer/client/errors';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import type { BmRequest } from '@shared/tools/bitsmixer/client/types';
import { COLOUR_BYTES } from '@shared/tools/bitsmixer/image-pixel';
import type { ImageInfo } from '@shared/tools/bitsmixer/image-value';

const BLOCK = 4096;
/** Blocks kept: 256 KiB */
const KEPT = 64;
/** Before a tile's */
const PRIORITY = 6;

export interface PixelBytes {
  offset: number;
  length: number;
}

/** An output of the engine's */
export interface Source {
  node: string;
  port: string;
}

export class PixelReader {
  /** By number, the one read longest ago first */
  private readonly blocks = new Map<number, Uint8Array>();
  private colours: Uint8Array | undefined;
  /** What each view wants, the last one asked for last */
  private readonly wants = new Map<object, PixelBytes>();
  private readonly failed = new Set<number | 'palette'>();
  private readonly listeners = new Set<() => void>();
  private reading: BmRequest | null = null;
  private changes = 0;
  private stopped = false;
  private paused = false;

  constructor(
    private readonly client: Pick<BmClient, 'request'>,
    /** What gives the image */
    private readonly image: Source,
    /** What gives its rows */
    private readonly rows: Source,
    private readonly info: Pick<ImageInfo, 'colours' | 'paletteAt'>
  ) {}

  readonly version = () => this.changes;
  readonly subscribe = (changed: () => void) => {
    this.listeners.add(changed);
    return () => void this.listeners.delete(changed);
  };

  /** The palette's colours, once they are here */
  get palette(): Uint8Array | undefined {
    return this.colours;
  }

  /** These bytes, if they are here */
  bytes({ offset, length }: PixelBytes): Uint8Array | null {
    const out = new Uint8Array(length);
    for (let at = 0; at < length; ) {
      const from = (offset + at) % BLOCK;
      const part = this.blocks
        .get(Math.floor((offset + at) / BLOCK))
        ?.subarray(from, from + length - at);
      if (!part?.length) return null;
      out.set(part, at);
      at += part.length;
    }
    return out;
  }

  /** What a view says the numbers of now; null: nothing */
  want(view: object, bytes: PixelBytes | null) {
    this.wants.delete(view);
    if (bytes) this.wants.set(view, bytes);
    this.failed.clear();
    this.next();
  }

  /** Reads nothing until it's over: the node gives another picture now, whose bytes aren't these */
  pause(paused: boolean) {
    this.paused = paused;
    if (paused) this.drop();
    else this.next();
  }

  stop() {
    this.stopped = true;
    this.drop();
    this.blocks.clear();
  }

  private drop() {
    this.reading?.cancel();
    this.reading = null;
  }

  private missing(): number | 'palette' | null {
    const { colours } = this.info;
    for (const { offset, length } of [...this.wants.values()].reverse()) {
      const last = Math.floor((offset + length - 1) / BLOCK);
      for (let block = Math.floor(offset / BLOCK); block <= last; block++)
        if (!this.blocks.has(block) && !this.failed.has(block)) return block;
      if (colours && !this.colours && !this.failed.has('palette')) return 'palette';
    }
    return null;
  }

  private next() {
    if (this.stopped || this.paused || this.reading) return;
    const wanted = this.missing();
    if (wanted !== null) void this.read(wanted);
  }

  private async read(wanted: number | 'palette') {
    const { node, port } = wanted === 'palette' ? this.image : this.rows;
    const [offset, length] =
      wanted === 'palette'
        ? [this.info.paletteAt, this.info.colours * COLOUR_BYTES]
        : [wanted * BLOCK, BLOCK];
    const request = this.client.request(node, port, offset, length, { priority: PRIORITY });
    this.reading = request;
    try {
      const { bytes } = await request.result;
      if (this.reading !== request) return;
      if (wanted === 'palette') this.colours = bytes;
      else this.blocks.set(wanted, bytes);
      for (const oldest of this.blocks.keys()) {
        if (this.blocks.size <= KEPT) break;
        this.blocks.delete(oldest);
      }
      this.changes++;
      for (const changed of this.listeners) changed();
    } catch (error) {
      if (this.reading !== request) return;
      this.failed.add(wanted);
      if (isRetryable(error))
        setTimeout(() => {
          if (this.failed.delete(wanted)) this.next();
        }, 50);
    }
    this.reading = null;
    this.next();
  }
}
