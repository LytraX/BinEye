/**
 * Reads of a value shared between its views (UI.md, "One monitor in two places"): a monitor on the
 * canvas and in the sidebar read the same windows of the same value, and asking the engine twice
 * would double the work on a large one.
 * - **In flight:** a window already asked for, for the same value, is joined: one engine request,
 *   cancelled only when every view that asked has cancelled. It runs at the highest priority any
 *   asker gave and is pinned when any asker pins it: a joiner that asks for more sends it again
 *   with that, and every asker gets the first answer.
 * - **Answered:** the last windows answered of a finished value (its size known) are kept, at
 *   most `KEEP_WINDOWS` of them and `KEEP_BYTES` in all, oldest out first; a view asking one again
 *   gets it at once. A reader that finds an answer short of what the value will have lets go of
 *   it (`forgetWindow`), so its next ask reaches the engine.
 *
 * A window is the value's while its value key is: a new value (an edit upstream) is another key,
 * and what was kept of the old one ages out. A request that names no value key yet (the engine
 * hasn't synced the node), that has its own abort signal or that asks for a format is passed
 * through as it is.
 */
import type { BmRequest, BmRequestOptions, BmWindow } from '@shared/tools/bitsmixer/client/types';
import { windowValueKey } from '@/bitsmixer/engine/value-keys';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';

export interface WindowSource {
  request(
    node: string,
    port: string | undefined,
    offset: number,
    length: number,
    options?: BmRequestOptions
  ): BmRequest;
}

const KEEP_WINDOWS = 64;
const KEEP_BYTES = 8 * 1024 * 1024;

interface InFlight {
  /** The engine request answering it now (a stronger one replaces it) */
  request: BmRequest;
  /** What every asker gets: the first answer of any of its requests */
  result: Promise<BmWindow>;
  priority: number;
  pin: boolean;
  users: number;
  /** Takes a request's answer as everyone's, unless one came first */
  answer(request: BmRequest): void;
}

interface Kept {
  window: BmWindow;
  bytes: number;
}

/** What the views asked, and what reached the engine: for the checks that count requests */
export const sharedReadCounts = { asked: 0, engine: 0, joined: 0, kept: 0 };

const inFlight = new WeakMap<WindowSource, Map<string, InFlight>>();
const kept = new WeakMap<WindowSource, Map<string, Kept>>();
/** The bytes kept, per client */
const keptBytes = new WeakMap<WindowSource, number>();
let nextId = -1;

function mapOf<V>(maps: WeakMap<WindowSource, Map<string, V>>, client: WindowSource) {
  let m = maps.get(client);
  if (!m) {
    m = new Map();
    maps.set(client, m);
  }
  return m;
}

function keyOf(
  node: string,
  port: string | undefined,
  offset: number,
  length: number,
  options: BmRequestOptions
): string | null {
  if (options.signal || options.format) return null;
  const value = windowValueKey(useEngineStore.getState().keys, node, port);
  if (value === undefined) return null;
  return JSON.stringify([
    node,
    port ?? '',
    value,
    offset,
    length,
    options.item ?? null,
    options.pass ?? null,
    options.shown ?? [],
  ]);
}

function keep(client: WindowSource, key: string, window: BmWindow): void {
  const m = mapOf(kept, client);
  let total = keptBytes.get(client) ?? 0;
  const old = m.get(key);
  if (old) {
    total -= old.bytes;
    m.delete(key);
  }
  const bytes = window.bytes.byteLength;
  if (bytes <= KEEP_BYTES) {
    m.set(key, { window, bytes });
    total += bytes;
  }
  for (const [k, v] of m) {
    if (m.size <= KEEP_WINDOWS && total <= KEEP_BYTES) break;
    m.delete(k);
    total -= v.bytes;
  }
  keptBytes.set(client, total);
}

/** The first engine request of a window, and the answer its askers share */
function start(
  client: WindowSource,
  pending: Map<string, InFlight>,
  key: string,
  node: string,
  port: string | undefined,
  offset: number,
  length: number,
  options: BmRequestOptions,
  priority: number,
  pin: boolean
): InFlight {
  let settle!: (w: BmWindow) => void;
  let fail!: (e: unknown) => void;
  const result = new Promise<BmWindow>((ok, ko) => {
    settle = ok;
    fail = ko;
  });
  // Cancelled by every asker, it may be waited on by none: not an unhandled failure
  result.catch(() => undefined);
  let settled = false;
  const finish = () => {
    settled = true;
    if (pending.get(key) === entry) pending.delete(key);
  };
  const entry: InFlight = {
    request: client.request(node, port, offset, length, options),
    result,
    priority,
    pin,
    users: 0,
    answer(request) {
      request.result.then(
        w => {
          if (settled) return;
          finish();
          // A window of a value still being made says nothing of its size yet: not kept
          if (w.size !== null) keep(client, key, w);
          settle(w);
        },
        e => {
          // A request replaced by a stronger one is cancelled: its error isn't the answer
          if (settled || entry.request !== request) return;
          finish();
          fail(e);
        }
      );
    },
  };
  pending.set(key, entry);
  entry.answer(entry.request);
  return entry;
}

/** A window asked again with a higher priority or a pin: sent again with them, the first let go */
function strengthen(
  client: WindowSource,
  entry: InFlight,
  node: string,
  port: string | undefined,
  offset: number,
  length: number,
  options: BmRequestOptions,
  priority: number,
  pin: boolean
): void {
  entry.priority = Math.max(entry.priority, priority);
  entry.pin = entry.pin || pin;
  const old = entry.request;
  entry.request = client.request(node, port, offset, length, {
    ...options,
    priority: entry.priority,
    pin: entry.pin,
  });
  entry.answer(entry.request);
  old.cancel();
}

/**
 * Lets go of a kept window: one its reader found short of what the value will have (a count not
 * made that far yet), so asking it again reaches the engine
 */
export function forgetWindow(
  client: WindowSource,
  node: string,
  port: string | undefined,
  offset: number,
  length: number,
  options: BmRequestOptions = {}
): void {
  const key = keyOf(node, port, offset, length, options);
  const m = kept.get(client);
  const old = key === null ? undefined : m?.get(key);
  if (!m || !old || key === null) return;
  m.delete(key);
  keptBytes.set(client, (keptBytes.get(client) ?? 0) - old.bytes);
}

/** A window of a node's output, shared with the other views reading the same value */
export function sharedRequest(
  client: WindowSource,
  node: string,
  port: string | undefined,
  offset: number,
  length: number,
  options: BmRequestOptions = {}
): BmRequest {
  sharedReadCounts.asked++;
  const key = keyOf(node, port, offset, length, options);
  if (key === null) {
    sharedReadCounts.engine++;
    return client.request(node, port, offset, length, options);
  }
  const done = mapOf(kept, client).get(key);
  if (done) {
    // Most recently used last
    const m = mapOf(kept, client);
    m.delete(key);
    m.set(key, done);
    sharedReadCounts.kept++;
    return { id: nextId--, result: Promise.resolve(done.window), cancel: () => undefined };
  }
  const pending = mapOf(inFlight, client);
  const priority = options.priority ?? 0;
  const pin = options.pin === true;
  let shared = pending.get(key);
  if (shared) {
    sharedReadCounts.joined++;
    if (priority > shared.priority || (pin && !shared.pin)) {
      sharedReadCounts.engine++;
      strengthen(client, shared, node, port, offset, length, options, priority, pin);
    }
  } else {
    sharedReadCounts.engine++;
    shared = start(client, pending, key, node, port, offset, length, options, priority, pin);
  }
  const entry = shared;
  entry.users++;
  let cancelled = false;
  return {
    id: entry.request.id,
    result: entry.result,
    cancel: () => {
      if (cancelled) return;
      cancelled = true;
      entry.users--;
      if (entry.users > 0) return;
      if (pending.get(key) === entry) pending.delete(key);
      entry.request.cancel();
    },
  };
}
