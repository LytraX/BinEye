import { act, fireEvent, renderHook } from '@testing-library/react';
import type { NodeCanvasEngine } from '../engine/node-canvas-engine';
import { SheetFit, useSheetFit } from './sheet-fit';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

/** The canvas of a window that size, and its nodes' layout changing */
function canvas(width = 800) {
  let layout: () => void = () => undefined;
  const fitToContent = jest.fn();
  const size = { width, height: width };
  const engine = {
    getContainerRect: () => size,
    fitToContent,
    subscribeLayout: (fn: () => void) => ((layout = fn), () => undefined),
  } as unknown as NodeCanvasEngine;
  const frames = () => act(() => jest.advanceTimersByTime(50));
  return { engine, fitToContent, size, frames, grow: () => (layout(), frames()) };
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

it('another sheet opening ends it', () => {
  const fit = new SheetFit();
  const { engine, fitToContent, frames } = canvas();
  renderHook(() => useSheetFit(engine, fit));
  fit.request();
  fit.cancel();
  frames();
  expect(fitToContent).not.toHaveBeenCalled();
});
