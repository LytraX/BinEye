/**
 * The web's start, in bytes (UI.md, "The start's loader"): BitsMixer's chunk, its CSS, its
 * engine's worker, glue and `.wasm`, against their sizes from the build. vite.config.ts
 * (`startSizes`) writes the sizes into this bundle in place of {@link SIZES}'s token; the dev
 * server's page has none, and its loader has no bar. The chunk's files count when they've come
 * (Resource Timing); the `.wasm` as it streams (the engine's client reports it).
 */
import { useStartStore } from './start-status';

// Replaced at the build by a Base64 JSON of { file name: bytes } (vite.config.ts, startSizes)
const SIZES = { raw: '__BINEYE_START_SIZES__' };

/** The build's sizes, or null (the dev server) */
export function startSizes(raw: string = SIZES.raw): Record<string, number> | null {
  try {
    const parsed = JSON.parse(atob(raw)) as unknown;
    if (typeof parsed !== 'object' || parsed === null) return null;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) if (typeof v === 'number' && v > 0) out[k] = v;
    return Object.keys(out).length ? out : null;
  } catch {
    return null;
  }
}

const isWasm = (file: string) => file.endsWith('.wasm');
let tracking: { sizes: Record<string, number>; came: Set<string>; wasm: number } | null = null;

function publish(): void {
  if (!tracking) return;
  const { sizes, came, wasm } = tracking;
  let done = 0;
  let total = 0;
  for (const [file, size] of Object.entries(sizes)) {
    total += size;
    if (isWasm(file)) done += Math.min(wasm, size);
    else if (came.has(file)) done += size;
  }
  useStartStore.getState().setBytes({ done, total });
}

/** Counts BitsMixer's files as they come (once per page; nothing without the build's sizes) */
export function trackStartBytes(sizes: Record<string, number> | null = startSizes()): void {
  if (tracking || !sizes || typeof PerformanceObserver === 'undefined') return;
  tracking = { sizes, came: new Set(), wasm: 0 };
  const names = Object.keys(sizes).filter(f => !isWasm(f));
  const seen = (entries: PerformanceEntryList) => {
    if (!tracking) return;
    let changed = false;
    for (const e of entries) {
      const path = new URL(e.name, location.href).pathname;
      const file = names.find(f => path.endsWith(`/${f}`));
      if (file && !tracking.came.has(file)) {
        tracking.came.add(file);
        changed = true;
      }
    }
    if (changed) publish();
  };
  try {
    new PerformanceObserver(list => seen(list.getEntries())).observe({
      type: 'resource',
      buffered: true,
    });
  } catch {
    tracking = null;
    return;
  }
  publish();
}

/** The `.wasm`'s bytes so far (the engine's client, as it streams) */
export function reportWasmBytes(bytes: number): void {
  if (!tracking) return;
  tracking.wasm = bytes;
  publish();
}

/** The tests: a new page */
export function resetStartBytes(): void {
  tracking = null;
}
