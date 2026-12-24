/**
 * An image value read from the engine through ordinary windows: its facts from its last 64 bytes
 * (the trailer, `image-value.ts`), and a hidden op's value whole (the picture a view draws, the PNG
 * a copy writes).
 */
import type { BmClient } from './client/client';
import { IMAGE_TRAILER, readImageTrailer, type ImageInfo } from './image-value';

/** The bytes one request reads */
const CHUNK = 1024 * 1024;

export interface ReadOptions {
  priority?: number;
  signal?: AbortSignal;
}

/** An image's facts: its size first (a byte's window says it once it's complete), then the trailer */
export async function readImageInfo(
  client: Pick<BmClient, 'request'>,
  node: string,
  port: string | undefined,
  { priority = 2, signal }: ReadOptions = {}
): Promise<ImageInfo | null> {
  const head = await client.request(node, port, 0, 1, { priority, signal }).result;
  if (head.size === null || head.size < IMAGE_TRAILER) return null;
  const at = head.size - IMAGE_TRAILER;
  const t = await client.request(node, port, at, IMAGE_TRAILER, { priority, signal }).result;
  return readImageTrailer(t.bytes);
}

/** A value's bytes, window after window */
export async function readParts(
  client: Pick<BmClient, 'request'>,
  node: string,
  port: string | undefined,
  { priority = 2, signal }: ReadOptions = {}
): Promise<Uint8Array[]> {
  const parts: Uint8Array[] = [];
  for (let at = 0; ; ) {
    const w = await client.request(node, port, at, CHUNK, { priority, signal }).result;
    signal?.throwIfAborted();
    parts.push(w.bytes);
    at += w.bytes.byteLength;
    if (w.bytes.byteLength < CHUNK || at === w.size) return parts;
  }
}
