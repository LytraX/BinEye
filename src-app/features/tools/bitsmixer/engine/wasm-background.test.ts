/**
 * The engine's .wasm kept after every web start (task 148 fix 3): the rule (kept already: nothing;
 * not kept: one download, kept; a failure: silent), and its timing (only once the start is over).
 */
import { markLoad, resetLoadMarks } from '@utils/load-marks';
import { FALLBACK_MS, afterStart, keepWasmNow, type KeepEnv } from './wasm-background';
import { trackWasmWork, wasmWorkSettled } from './wasm-cache';

const URL_A = 'https://bineye.test/assets/bm-engine-worker-A.wasm';
const wasm = () => new Uint8Array([0, 0x61, 0x73, 0x6d, 1]).buffer;
const html = () => new TextEncoder().encode('<!doctype html>').buffer;
/** What the rule reads of a response */
const response = (ok: boolean, bytes: ArrayBuffer) =>
  ({ ok, arrayBuffer: () => Promise.resolve(bytes) }) as unknown as Response;

function env(over: Partial<KeepEnv> = {}) {
  const calls = { fetch: 0, keep: 0 };
  const e: KeepEnv = {
    url: URL_A,
    cached: () => Promise.resolve(null),
    fetch: () => {
      calls.fetch++;
      return Promise.resolve(response(true, wasm()));
    },
    keep: () => {
      calls.keep++;
      return Promise.resolve();
    },
    settled: () => Promise.resolve(),
    ...over,
  };
  return { e, calls };
}

describe('the rule', () => {
  it('kept already: nothing is fetched', async () => {
    const { e, calls } = env({ cached: () => Promise.resolve(response(true, wasm())) });
    expect(await keepWasmNow(e)).toBe('kept-already');
    expect(calls).toEqual({ fetch: 0, keep: 0 });
  });

  it('not kept: one download, kept', async () => {
    const { e, calls } = env();
    expect(await keepWasmNow(e)).toBe('kept');
    expect(calls).toEqual({ fetch: 1, keep: 1 });
  });

  it('a failure is silent: offline, an HTTP error, a page that isn’t WebAssembly', async () => {
    const offline = env({ fetch: () => Promise.reject(new TypeError('Failed to fetch')) });
    await expect(keepWasmNow(offline.e)).resolves.toBe('failed');
    const http = env({ fetch: () => Promise.resolve(response(false, wasm())) });
    await expect(keepWasmNow(http.e)).resolves.toBe('failed');
    const page = env({ fetch: () => Promise.resolve(response(true, html())) });
    await expect(keepWasmNow(page.e)).resolves.toBe('failed');
    expect(page.calls.keep).toBe(0);
    const full = env({ keep: () => Promise.reject(new Error('QuotaExceededError')) });
    await expect(keepWasmNow(full.e)).resolves.toBe('failed');
  });

  it('waits for a download already in flight (BitsMixer’s start), then finds it kept', async () => {
    let finish!: () => void;
    let kept = false;
    void trackWasmWork(
      new Promise<void>(resolve => {
        finish = () => {
          kept = true;
          resolve();
        };
      })
    );
    const { e, calls } = env({
      settled: wasmWorkSettled,
      cached: () => Promise.resolve(kept ? response(true, wasm()) : null),
    });
    const result = keepWasmNow(e);
    await Promise.resolve();
    expect(calls.fetch).toBe(0);
    finish();
    expect(await result).toBe('kept-already');
    expect(calls.fetch).toBe(0);
  });

  it('its own download counts as in flight while it runs', async () => {
    let release!: () => void;
    const { e } = env({
      fetch: () =>
        new Promise<Response>(resolve => {
          release = () => resolve(response(true, wasm()));
        }),
      track: trackWasmWork,
    });
    const result = keepWasmNow(e);
    let settled = false;
    await new Promise(r => setTimeout(r, 0));
    void wasmWorkSettled().then(() => (settled = true));
    await new Promise(r => setTimeout(r, 0));
    expect(settled).toBe(false);
    release();
    expect(await result).toBe('kept');
    await new Promise(r => setTimeout(r, 0));
    expect(settled).toBe(true);
  });
});

describe('when', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    resetLoadMarks();
  });
  afterEach(() => jest.useRealTimers());

  it('never during the start: after the tool takes input, at an idle moment', () => {
    const fn = jest.fn();
    afterStart(fn);
    jest.advanceTimersByTime(FALLBACK_MS - 1);
    expect(fn).not.toHaveBeenCalled();
    markLoad('input-ready');
    jest.runOnlyPendingTimers();
    expect(fn).toHaveBeenCalledTimes(1);
    // The fallback doesn't run it again
    jest.advanceTimersByTime(FALLBACK_MS);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('a start already over runs it at the next idle moment', () => {
    markLoad('input-ready');
    const fn = jest.fn();
    afterStart(fn);
    expect(fn).not.toHaveBeenCalled();
    jest.runOnlyPendingTimers();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('a page that never takes input as a tool (Settings) runs it after the fallback', () => {
    const fn = jest.fn();
    afterStart(fn);
    jest.advanceTimersByTime(FALLBACK_MS);
    jest.runOnlyPendingTimers();
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
