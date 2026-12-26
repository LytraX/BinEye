import { createContext, useContext } from 'react';
import { useSnapshot } from '@utils/store/shown-value';
import { useOwnerWindow } from '@ui/owner-window';

/**
 * Extra scale a canvas is displayed at beyond devicePixelRatio, e.g. the calculator sheet's zoom.
 * Canvases are bitmaps: when an ancestor CSS transform scales them up they blur, so they must be
 * rendered at this scale too. Provide a settled value (not one that changes every frame).
 */
export const CanvasRenderScaleContext = createContext(1);

/** Largest backing store side, in device pixels */
export const MAX_BACKING_SIZE = 4096;

interface RatioSource {
  subscribe: (onChange: () => void) => () => void;
  get: () => number;
}

/** Each window's ratio, read and followed there (a window on another monitor has its own) */
const sources = new WeakMap<Window, RatioSource>();

function ratioSource(win: Window): RatioSource {
  let source = sources.get(win);
  if (source) return source;
  source = {
    subscribe(onChange) {
      let query: MediaQueryList | null = null;

      const handleChange = () => {
        listen();
        onChange();
      };

      // A resolution query only matches the current ratio, so re-create it after every change
      const listen = () => {
        query?.removeEventListener('change', handleChange);
        query = win.matchMedia(`(resolution: ${win.devicePixelRatio}dppx)`);
        query.addEventListener('change', handleChange);
      };

      listen();
      return () => query?.removeEventListener('change', handleChange);
    },
    get: () => win.devicePixelRatio || 1,
  };
  sources.set(win, source);
  return source;
}

/**
 * devicePixelRatio of the window the UI is drawn in, updated when it changes (moving between
 * monitors, browser zoom)
 */
export function useDevicePixelRatio(): number {
  const source = ratioSource(useOwnerWindow());
  return useSnapshot(source.subscribe, source.get);
}

/** Device pixels per CSS pixel a canvas should be rendered at */
export function useCanvasScale(): number {
  return useDevicePixelRatio() * useContext(CanvasRenderScaleContext);
}

export interface PrepareCanvasOptions {
  /**
   * A CPU-backed (unaccelerated) context. Such a canvas isn't a composited layer of its own, which
   * makes pages with many canvases cheaper to scroll and update. Only the first `getContext` call
   * of a canvas sets it: nothing may get the canvas's context before this.
   */
  willReadFrequently?: boolean;
  /** Its own cap in place of MAX_BACKING_SIZE, for a tall canvas that no zoom scales up */
  maxBackingSize?: number;
}

/**
 * Size a canvas to `width`×`height` CSS px with a backing store at `scale` (capped), clear it and
 * return a context whose coordinates are in CSS px.
 */
export function prepareCanvas(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  scale: number,
  { willReadFrequently = false, maxBackingSize = MAX_BACKING_SIZE }: PrepareCanvasOptions = {}
): CanvasRenderingContext2D | null {
  const ctx = willReadFrequently
    ? canvas.getContext('2d', { willReadFrequently: true })
    : canvas.getContext('2d');
  if (!ctx || width <= 0 || height <= 0) return null;

  const effectiveScale = Math.min(scale, maxBackingSize / width, maxBackingSize / height);
  const backingWidth = Math.max(1, Math.round(width * effectiveScale));
  const backingHeight = Math.max(1, Math.round(height * effectiveScale));

  if (canvas.width !== backingWidth || canvas.height !== backingHeight) {
    canvas.width = backingWidth;
    canvas.height = backingHeight;
  }
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, backingWidth, backingHeight);
  ctx.setTransform(backingWidth / width, 0, 0, backingHeight / height, 0, 0);

  return ctx;
}
