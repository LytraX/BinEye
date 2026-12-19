import { act, fireEvent, renderHook } from '@testing-library/react';
import type { NodeCanvasEngine } from '../engine/node-canvas-engine';
import { SheetFit, useSheetFit } from './sheet-fit';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

/** The canvas of a window that size, and its nodes' layout changing */
function canvas(width = 800) {
  let layout: () => void = () => undefined;
  const fitToContent = jest.fn();
  const fitToNodes = jest.fn();
  const size = { width, height: width };
  const engine = {
    getContainerRect: () => size,
    getContainer: () => document.body,
    fitToContent,
    fitToNodes,
    subscribeLayout: (fn: () => void) => ((layout = fn), () => undefined),
  } as unknown as NodeCanvasEngine;
  const frames = () => act(() => jest.advanceTimersByTime(50));
  return { engine, fitToContent, fitToNodes, size, frames, grow: () => (layout(), frames()) };
}

it('fits as the sheet opens and while its nodes grow, until the user does anything', () => {
  const fit = new SheetFit();
  const { engine, fitToContent, frames, grow } = canvas();
  renderHook(() => useSheetFit(engine, fit));
  frames();
  grow();
  expect(fitToContent).not.toHaveBeenCalled();

  fit.request();
  frames();
  grow();
  expect(fitToContent).toHaveBeenCalledTimes(2);

  fireEvent.wheel(window);
  grow();
  expect(fitToContent).toHaveBeenCalledTimes(2);
});

it('one asked for while the canvas isn’t shown waits until it is', () => {
  const fit = new SheetFit();
  fit.request();
  const { engine, fitToContent, size, frames, grow } = canvas(0);
  renderHook(() => useSheetFit(engine, fit));
  frames();
  expect(fitToContent).not.toHaveBeenCalled();
  size.width = size.height = 800;
  grow();
  expect(fitToContent).toHaveBeenCalledTimes(1);
});

it('another document opening ends it', () => {
  const fit = new SheetFit();
  const { engine, fitToContent, frames } = canvas();
  renderHook(() => useSheetFit(engine, fit));
  fit.request();
  fit.cancel();
  frames();
  expect(fitToContent).not.toHaveBeenCalled();
});

describe('a document’s other sheets', () => {
  const shown = (later?: string[]) => {
    const fit = new SheetFit();
    const drawn = canvas();
    renderHook(() => useSheetFit(drawn.engine, fit));
    if (later) fit.request(later);
    drawn.frames();
    /** A click on a tab: the press ends the fit of the sheet that leaves */
    const tab = (sheet: string) => {
      drawn.fitToContent.mockClear();
      fireEvent.pointerDown(window);
      fit.show(sheet);
      drawn.frames();
      return drawn.fitToContent.mock.calls.length;
    };
    return { fit, tab, ...drawn };
  };

  it('each is fitted the first time it’s shown, and never again', () => {
    const { tab, grow, fitToContent } = shown(['two', 'three']);
    expect(tab('two')).toBe(1);
    grow();
    expect(fitToContent).toHaveBeenCalledTimes(2);
    expect(tab('one')).toBe(0);
    grow();
    expect(fitToContent).not.toHaveBeenCalled();
    expect(tab('two')).toBe(0);
    expect(tab('three')).toBe(1);
  });

  it('a document that asks for nothing, or opens over one that did, keeps its views', () => {
    expect(shown().tab('two')).toBe(0);
    const { fit, tab } = shown(['two']);
    fit.cancel();
    expect(tab('two')).toBe(0);
  });
});

let resize: (() => void) | null = null;
beforeAll(() => {
  Object.assign(globalThis, {
    ResizeObserver: class {
      constructor(run: () => void) {
        resize = run;
      }
      observe = () => undefined;
      disconnect = () => (resize = null);
    },
  });
});

it('nodes to show are followed while they grow, and not by the sheet’s later changes', () => {
  const fit = new SheetFit();
  fit.showNodes(['a']);
  const { engine, fitToContent, fitToNodes, frames, grow } = canvas();
  renderHook(() => useSheetFit(engine, fit));
  frames();
  grow();
  expect(fitToNodes.mock.calls).toEqual([
    [['a'], 40],
    [['a'], 40],
  ]);
  // A panel opened beside the sheet
  resize?.();
  frames();
  expect(fitToNodes).toHaveBeenCalledTimes(3);
  fitToNodes.mockClear();
  act(() => jest.advanceTimersByTime(1000));
  expect(resize).toBeNull();
  grow();
  expect(fitToNodes).not.toHaveBeenCalled();
  fit.request();
  frames();
  expect(fitToNodes).not.toHaveBeenCalled();
  expect(fitToContent).toHaveBeenCalledTimes(1);
});
