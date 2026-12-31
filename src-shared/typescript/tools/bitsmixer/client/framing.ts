/**
 * BitsMixer's client: how a window travels on each desktop route (docs/en/architecture/bitsmixer/
 * HOST.md, "The routes"). Pure functions and a slot pool, so Jest tests them without a webview.
 *
 * - The custom scheme (D): one window per request, at most 1 MiB (14.5.1), asked as
 *     bineye-bm://engine/w?rid=7&node=aes&port=out&offset=0&length=65536&priority=10&pin=1
 *   and answered with a framed body: [the JSON's length: u32 LE][the reply's JSON][the bytes].
 * - The shared buffer (E): the page cuts WebView2's SharedBuffer into slots; a read names its slot
 *   (dst, cap), and the engine writes the window there.
 */
import type { BmPieceReply, BmPieceRequest } from './types';

export const SCHEME = 'bineye-bm';
/** No custom-scheme reply larger than about 1 MiB (14.5.1); the host's slot is this size */
export const MAX_SCHEME_PIECE = 1 << 20;

export function windowUrl(req: BmPieceRequest): string {
  const q: string[] = [
    `rid=${req.rid}`,
    `node=${encodeURIComponent(req.node)}`,
    `offset=${req.offset}`,
    `length=${req.length}`,
  ];
  if (req.port) q.push(`port=${encodeURIComponent(req.port)}`);
  if (req.priority !== undefined) q.push(`priority=${Math.trunc(req.priority)}`);
  if (req.pin) q.push('pin=1');
  if (req.format) q.push('format=1');
  if (req.runCovered) q.push('runCovered=1');
  if (req.item) q.push(`item=${Math.trunc(req.item)}`);
  if (req.pass) q.push(`pass=${Math.trunc(req.pass)}`);
  if (req.shown?.length) q.push(`shown=${encodeURIComponent(JSON.stringify(req.shown))}`);
  return `${SCHEME}://engine/w?${q.join('&')}`;
}

/** The reply and the bytes of a custom-scheme body; throws on a body that isn't one */
export function parseFramedBody(body: ArrayBuffer): { reply: BmPieceReply; bytes: Uint8Array } {
  if (body.byteLength < 4) throw new Error('the reply is too short to be framed');
  const view = new DataView(body);
  const n = view.getUint32(0, true);
  if (4 + n > body.byteLength) throw new Error('the reply is shorter than its JSON');
  const json = new TextDecoder().decode(new Uint8Array(body, 4, n));
  const reply = JSON.parse(json) as BmPieceReply;
  if (typeof reply !== 'object' || reply === null || typeof reply.ok !== 'boolean') {
    throw new Error('the reply is not an engine reply');
  }
  const bytes = new Uint8Array(body, 4 + n);
  if (reply.ok && reply.outcome === 'value' && reply.length !== bytes.byteLength) {
    throw new Error(`the reply says ${reply.length} bytes, the body has ${bytes.byteLength}`);
  }
  return { reply, bytes };
}

/** The same framing, for tests and fakes */
export function frameBody(reply: BmPieceReply, bytes?: Uint8Array): ArrayBuffer {
  const json = new TextEncoder().encode(JSON.stringify(reply));
  const out = new Uint8Array(4 + json.byteLength + (bytes?.byteLength ?? 0));
  new DataView(out.buffer).setUint32(0, json.byteLength, true);
  out.set(json, 4);
  if (bytes) out.set(bytes, 4 + json.byteLength);
  return out.buffer;
}

/** A window cut into pieces of at most `max` bytes, in order */
export function splitWindow(
  offset: number,
  length: number,
  max: number
): { offset: number; length: number }[] {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new RangeError('offset: an integer >= 0');
  if (!Number.isSafeInteger(length) || length < 1) throw new RangeError('length: an integer >= 1');
  if (!Number.isSafeInteger(max) || max < 1) throw new RangeError('max: an integer >= 1');
  const pieces: { offset: number; length: number }[] = [];
  for (let o = offset, end = offset + length; o < end; o += max) {
    pieces.push({ offset: o, length: Math.min(max, end - o) });
  }
  return pieces;
}

/**
 * Fixed slots in a buffer, handed out in turn: a read takes one and gives it back when its bytes
 * are copied out. A read that finds none waits for one.
 */
export class SlotPool {
  readonly slotSize: number;
  readonly count: number;
  private free: number[] = [];
  private waiting: ((slot: number) => void)[] = [];

  constructor(bufferSize: number, slotSize: number) {
    if (slotSize < 1 || bufferSize < slotSize) throw new RangeError('a slot must fit the buffer');
    this.slotSize = slotSize;
    this.count = Math.floor(bufferSize / slotSize);
    for (let k = this.count - 1; k >= 0; k--) this.free.push(k);
  }

  get available(): number {
    return this.free.length;
  }

  acquire(): Promise<number> {
    const slot = this.free.pop();
    if (slot !== undefined) return Promise.resolve(slot);
    return new Promise(resolve => this.waiting.push(resolve));
  }

  release(slot: number): void {
    if (!Number.isInteger(slot) || slot < 0 || slot >= this.count) {
      throw new RangeError(`no slot ${slot}`);
    }
    const next = this.waiting.shift();
    if (next) next(slot);
    else this.free.push(slot);
  }

  offsetOf(slot: number): number {
    return slot * this.slotSize;
  }
}
