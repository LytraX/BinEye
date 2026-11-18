/**
 * The hex monitor's windows (UI.md, "The hex monitor"): the view shows rows of 16 bytes and reads
 * the value in 64 KB windows, never the whole value. Which windows a view needs: the ones under
 * the visible rows (asked first, pinned), and one on each side (asked after, not pinned), so a
 * scroll of a few rows never waits. Pure: the hook asks the engine for what this returns.
 */

/** The bytes one request reads (bitsmixer.md 14.1) */
export const WINDOW_BYTES = 64 * 1024;
/** The bytes one row shows */
export const ROW_BYTES = 16;
/** The rows one window holds */
export const ROWS_PER_WINDOW = WINDOW_BYTES / ROW_BYTES;

/** The largest offset a request can name (the engine's offsets are below 2^53) */
export const MAX_OFFSET = Number.MAX_SAFE_INTEGER - WINDOW_BYTES;

export interface HexView {
  /** The first row shown */
  firstRow: number;
  /** How many rows fit */
  rows: number;
}

export interface WindowPlan {
  /** Under the visible rows: asked first, with the highest priority, pinned */
  visible: number[];
  /** One before and one after: asked next, lower priority */
  around: number[];
}

/** How many rows a value of this many bytes has */
export function rowCount(bytes: number): number {
  return Math.ceil(bytes / ROW_BYTES);
}

/** The first row a view may start at: its last rows end at the value's end */
export function clampFirstRow(firstRow: number, rows: number, totalRows: number): number {
  const max = Math.max(0, totalRows - rows);
  return Math.min(Math.max(0, Math.floor(firstRow)), max);
}

/** The windows a view needs, for a value of `bytes` bytes known so far */
export function planWindows(view: HexView, bytes: number): WindowPlan {
  if (bytes <= 0 || view.rows <= 0) return { visible: [], around: [] };
  const lastWindow = Math.floor((bytes - 1) / WINDOW_BYTES);
  const start = view.firstRow * ROW_BYTES;
  const end = Math.min(bytes, (view.firstRow + view.rows) * ROW_BYTES) - 1;
  const first = Math.min(lastWindow, Math.floor(start / WINDOW_BYTES));
  const last = Math.min(lastWindow, Math.max(first, Math.floor(end / WINDOW_BYTES)));
  const visible: number[] = [];
  for (let w = first; w <= last; w++) visible.push(w);
  const around: number[] = [];
  if (first > 0) around.push(first - 1);
  if (last < lastWindow) around.push(last + 1);
  return { visible, around };
}

/**
 * An offset typed in the Go to field: `0x1f00` and anything with a-f is hex, else decimal; null
 * when it isn't a non-negative number
 */
export function parseOffset(text: string): number | null {
  const s = text.trim().replace(/[\s_]/g, '').toLowerCase();
  if (!s) return null;
  let v: number;
  if (s.startsWith('0x')) {
    if (!/^0x[0-9a-f]+$/.test(s)) return null;
    v = parseInt(s.slice(2), 16);
  } else if (/^[0-9]+$/.test(s)) {
    v = parseInt(s, 10);
  } else if (/^[0-9a-f]+h?$/.test(s)) {
    v = parseInt(s.replace(/h$/, ''), 16);
  } else {
    return null;
  }
  return Number.isSafeInteger(v) ? v : null;
}

/** The first row that shows an offset near the top of the view (a row of context above it) */
export function rowForOffset(offset: number, rows: number, totalRows: number): number {
  return clampFirstRow(Math.floor(offset / ROW_BYTES) - 1, rows, totalRows);
}

/** The scrollbar's thumb: its top and height in px, at least `minThumb` high */
export function thumbOf(
  view: HexView,
  totalRows: number,
  track: number,
  minThumb = 20
): { top: number; height: number } {
  if (totalRows <= view.rows || track <= 0) return { top: 0, height: track };
  const height = Math.max(minThumb, Math.min(track, (view.rows / totalRows) * track));
  const range = Math.max(1, totalRows - view.rows);
  return { top: (Math.min(view.firstRow, range) / range) * (track - height), height };
}

/** The first row for a thumb whose top is at `top` px (a drag, a click on the track) */
export function rowForThumb(
  top: number,
  view: HexView,
  totalRows: number,
  track: number,
  minThumb = 20
): number {
  const { height } = thumbOf(view, totalRows, track, minThumb);
  const free = track - height;
  if (free <= 0) return 0;
  const range = Math.max(0, totalRows - view.rows);
  return clampFirstRow(
    Math.round((Math.max(0, Math.min(free, top)) / free) * range),
    view.rows,
    totalRows
  );
}

/**
 * The windows the monitor keeps: at most `capacity`, the least recently used going first, never
 * one the view needs now. Pure bookkeeping; the bytes live with the hook.
 */
export class WindowLru<T> {
  private readonly map = new Map<number, T>();

  constructor(private readonly capacity: number) {}

  get(index: number): T | undefined {
    const v = this.map.get(index);
    if (v !== undefined) {
      this.map.delete(index);
      this.map.set(index, v);
    }
    return v;
  }

  has(index: number): boolean {
    return this.map.has(index);
  }

  set(index: number, value: T, keep: ReadonlySet<number> = new Set()): void {
    this.map.delete(index);
    this.map.set(index, value);
    for (const k of this.map.keys()) {
      if (this.map.size <= this.capacity) break;
      if (!keep.has(k) && k !== index) this.map.delete(k);
    }
  }

  clear(): void {
    this.map.clear();
  }

  get size(): number {
    return this.map.size;
  }

  keys(): number[] {
    return [...this.map.keys()];
  }
}
