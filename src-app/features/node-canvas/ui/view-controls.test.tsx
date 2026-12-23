import { fireEvent, render, screen } from '@testing-library/react';
import '@i18n';
import { NodeCanvasEngineProvider } from '../engine/engine-context';
import { ViewControls } from './view-controls';

beforeAll(() => {
  window.ResizeObserver ??= class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  } as unknown as typeof ResizeObserver;
});
afterEach(() => jest.restoreAllMocks());

/** Each button 100 px wide, the pair of Move and Select 60, in a row of `width` */
const show = (width: number, onDragLockChange = jest.fn()) => {
  jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width);
  jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    return new DOMRect(0, 0, this.hasAttribute('data-canvas-drag-toggle') ? 60 : 100, 32);
  });
  render(
    <NodeCanvasEngineProvider>
      <div style={{ padding: 0, columnGap: 0 }}>
        <ViewControls dragLock onDragLockChange={onDragLockChange} />
      </div>
    </NodeCanvasEngineProvider>
  );
  return onDragLockChange;
};
const button = (name: string) => screen.queryByRole('button', { name });

it('keeps Move and Select in the row while the "⋯" fits beside them', () => {
  show(160);
  expect(button('Move')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'More view controls' }));
  expect(screen.getAllByRole('menuitem').map(e => e.textContent)).toEqual([
    'Reset Zoom',
    'Center & Fit',
  ]);
  expect(screen.queryAllByRole('menuitemcheckbox')).toEqual([]);
});

it('has them in the "⋯" menu, the one in use ticked, when the row has no room for both', () => {
  const onDragLockChange = show(150);
  expect(button('Move')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'More view controls' }));
  const ticked = screen
    .getAllByRole('menuitemcheckbox')
    .map(e => [e.textContent, e.getAttribute('aria-checked')]);
  expect(ticked).toEqual([
    ['Move', 'true'],
    ['Select', 'false'],
  ]);
  fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Select' }));
  expect(onDragLockChange.mock.calls).toEqual([[false]]);
});
