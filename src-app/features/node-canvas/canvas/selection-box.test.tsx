/** Which nodes the selection box takes, and what the canvas's cursor goes by, on a canvas of its own */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, fireEvent, render } from '@testing-library/react';
import { NodeCanvasEngineProvider } from '../engine/engine-context';
import { NodeCanvasEngine } from '../engine/node-canvas-engine';
import { NodeShell } from '../nodes/node-shell';
import { NodeCanvas } from './node-canvas';
import { pressKey, moveMouse, press, release, setUpPage } from './several-nodes-test-utils';

const ignore = () => undefined;
const NODES = [
  { id: 'a', x: 0, y: 0 },
  { id: 'b', x: 300, y: 0 },
  { id: 'c', x: 0, y: 300 },
];
/** What the world shows at a client point, with the viewport given */
interface View {
  x: number;
  y: number;
  zoom: number;
}

let selected: string[];
let changes: string[][];
const settled = jest.fn();
const refused = jest.fn();
const drawnNodes = jest.fn();
let engine: NodeCanvasEngine;

const draw = (view: View, { spacePressed = false, dragLock = false, nodes = NODES } = {}) => (
  <NodeCanvasEngineProvider engine={engine}>
    <NodeCanvas
      nodes={nodes}
      edges={[]}
      renderNode={node => {
        drawnNodes();
        return (
          <NodeShell key={node.id} node={node}>
            <p data-testid={node.id} />
          </NodeShell>
        );
      }}
      edgeColor={() => ''}
      background=""
      renderScale={view.zoom}
      spacePressed={spacePressed}
      dragLock={dragLock}
      connectionState={null}
      onSpacePressedChange={ignore}
      onConnectionStateChange={ignore}
      onHoveredPortChange={ignore}
      sheetKey=""
      selection={{
        color: 'red',
        selected: () => selected,
        set(ids) {
          selected = ids;
          changes.push(ids);
        },
        settled,
      }}
      onNodesToFront={ignore}
      onNodesMove={ignore}
      onNodeDragRefused={refused}
      onConnectionDrop={ignore}
    >
      <p data-testid="notice" />
    </NodeCanvas>
  </NodeCanvasEngineProvider>
);

const SHIFT = { shiftKey: true };
const canvas = () => document.querySelector('[data-node-canvas-container]') as HTMLElement;
const frame = () => document.querySelector('[data-node-canvas-box]') as HTMLElement;

/** A sheet panned and zoomed, and its world's points in client coordinates */
function show(view: View, options = {}) {
  engine = new NodeCanvasEngine();
  const page = render(draw(view, options));
  act(() => engine.setViewport(view, { commit: false }));
  const at = (x: number, y: number) => ({
    x: x * view.zoom + view.x,
    y: y * view.zoom + view.y,
  });
  const to = (x: number, y: number) => moveMouse(at(x, y).x, at(x, y).y);
  return { at, to, page };
}

beforeAll(setUpPage);
afterAll(() => jest.restoreAllMocks());
beforeEach(() => {
  selected = [];
  changes = [];
  settled.mockClear();
  refused.mockClear();
});

describe.each([0.5, 1, 2])('at zoom %s, panned', zoom => {
  const view = { x: 137, y: -61, zoom };

  it('takes the nodes it touches as it grows, and lets them go as it gets smaller', () => {
    const { at, to } = show(view);
    // Every node is 100 × 40 of the sheet, whatever the zoom
    press(canvas(), at(150, 90), SHIFT);
    to(101, 41);
    expect(selected).toEqual([]);
    to(99, 39);
    expect(selected).toEqual(['a']);
    to(301, 39);
    expect(selected).toEqual(['b']);
    to(99, 301);
    expect(selected).toEqual(['c']);
    to(90, 30);
    expect(selected).toEqual(['a']);
    release();
    expect(selected).toEqual(['a']);
  });

  it('is drawn from its first corner to the pointer, and gone at the release', () => {
    const { at, to } = show(view);
    expect(frame()).not.toBeVisible();
    press(canvas(), at(200, 100), SHIFT);
    to(120, 260);
    expect(frame()).toBeVisible();
    const corner = at(120, 100);
    expect(frame().style).toMatchObject({
      transform: `translate(${corner.x}px, ${corner.y}px)`,
      width: `${80 * zoom}px`,
      height: `${160 * zoom}px`,
    });
    release();
    expect(frame()).not.toBeVisible();
  });
});

const PLAIN = { x: 0, y: 0, zoom: 1 };

it('adds to what was selected, which it never lets go, and tells of it once at the release', () => {
  selected = ['c'];
  const { to } = show(PLAIN);
  press(canvas(), { x: 200, y: 100 }, SHIFT);
  to(50, 20);
  expect(selected).toEqual(['c', 'a']);
  to(50, 21);
  to(50, 22);
  expect(changes).toHaveLength(1);
  to(190, 100);
  expect(selected).toEqual(['c']);
  to(50, 20);
  expect(settled).not.toHaveBeenCalled();
  release();
  expect(settled).toHaveBeenCalledTimes(1);
  expect(selected).toEqual(['c', 'a']);
});

it('Escape drops it with what it took, and is no one else’s', () => {
  selected = ['c'];
  const { to } = show(PLAIN);
  const later = jest.fn();
  window.addEventListener('keydown', later);
  press(canvas(), { x: 200, y: 100 }, SHIFT);
  to(50, 20);
  pressKey('Escape');
  expect(selected).toEqual(['c']);
  expect(frame()).not.toBeVisible();
  expect(later).not.toHaveBeenCalled();
  to(40, 10);
  release();
  expect(selected).toEqual(['c']);
  pressKey('Escape');
  expect(later).toHaveBeenCalledTimes(1);
  window.removeEventListener('keydown', later);
});

it('a click, or a move of a pixel or two, draws nothing', () => {
  selected = ['c'];
  const { to } = show(PLAIN);
  press(canvas(), { x: 101, y: 41 }, SHIFT);
  to(99, 39);
  expect(frame()).not.toBeVisible();
  release();
  expect(changes).toEqual([]);
  expect(settled).not.toHaveBeenCalled();
});

it('stays on the sheet when the wheel zooms it', () => {
  const { to } = show(PLAIN);
  press(canvas(), { x: 200, y: 100 }, SHIFT);
  to(150, 60);
  expect(selected).toEqual([]);
  act(() => engine.setViewport({ x: 0, y: 0, zoom: 2 }));
  // The pointer is at 75, 30 of the sheet now, and the first corner is where it was: 200, 100
  expect(selected).toEqual(['a']);
  expect(frame().style).toMatchObject({ width: '250px', height: '140px' });
  release();
});

it('a node taken away while it is drawn is not selected again', () => {
  selected = ['c'];
  const { to, page } = show(PLAIN);
  press(canvas(), { x: 200, y: 100 }, SHIFT);
  to(50, 20);
  expect(selected).toEqual(['c', 'a']);
  page.rerender(draw(PLAIN, { nodes: NODES.slice(0, 2) }));
  to(50, 21);
  expect(selected).toEqual(['a']);
  release();
});

it.each([
  ['with Shift, where a drag pans', { dragLock: true }, 'canvas', SHIFT, true],
  ['without Shift, where a drag pans', { dragLock: true }, 'canvas', {}, false],
  ['without Shift, where a drag selects', {}, 'canvas', {}, true],
  ['without Shift, from a node', {}, 'a', {}, false],
  ['with Space held, which pans', { spacePressed: true }, 'canvas', SHIFT, false],
  ['from a node', {}, 'a', SHIFT, false],
  ['from what floats over the canvas', {}, 'notice', SHIFT, false],
  ['with the right button', {}, 'canvas', { ...SHIFT, button: 2 }, false],
])('%s', (_name, options, from, keys, drawn) => {
  const { to, page } = show(PLAIN, options);
  press(from === 'canvas' ? canvas() : page.getByTestId(from), { x: 200, y: 100 }, keys);
  to(50, 20);
  expect(!frame().hidden).toBe(drawn);
  const pans = 'spacePressed' in options || ('dragLock' in options && !drawn);
  expect(engine.getViewport()).toMatchObject(pans ? { x: -150, y: -80 } : { x: 0, y: 0 });
  fireEvent.mouseUp(window);
});

describe('the cursor says what a drag would do', () => {
  const drag = () => canvas().getAttribute('data-node-canvas-drag');
  const shiftMarked = () => canvas().hasAttribute('data-shift-held');
  const shift = (held: boolean) =>
    fireEvent[held ? 'keyDown' : 'keyUp'](document.body, { key: 'Shift', shiftKey: held });

  it.each([
    ['pans', { dragLock: true }],
    ['selects', {}],
    ['pans-all', { dragLock: true, spacePressed: true }],
    ['pans-all', { spacePressed: true }],
  ])('%s', (says, options) => {
    show(PLAIN, options);
    expect(drag()).toBe(says);
  });

  it('is panning from the press to the release', () => {
    show(PLAIN, { dragLock: true });
    press(canvas());
    expect(drag()).toBe('panning');
    release();
    expect(drag()).toBe('pans');
  });

  it('with Space held, also over the nodes', () => {
    show(PLAIN, { dragLock: true, spacePressed: true });
    press(canvas());
    expect(drag()).toBe('panning-all');
    release();
    expect(drag()).toBe('pans-all');
  });

  it('is a closed hand over the page while the sheet moves', () => {
    const hand = () => document.querySelector<HTMLElement>('[data-drag-cover]')?.style.cursor;
    for (const options of [{ dragLock: true }, { spacePressed: true }]) {
      const { page } = show({ x: 0, y: 0, zoom: 1 }, options);
      press(canvas());
      expect(hand()).toBeUndefined();
      moveMouse(40, 0);
      expect(hand()).toBe('grabbing');
      release();
      expect(hand()).toBeUndefined();
      page.unmount();
    }
  });

  // Any `*` after a state: the browser then restyles all that is in the nodes at each press, a long
  // text of theirs for seconds
  it('by rules that name what they style', () => {
    const file = path.join(__dirname, 'node-canvas.module.scss');
    const rules = readFileSync(file, 'utf8')
      .replace(/\/\/.*/g, '')
      .split('{');
    const states = rules.filter(rule => /\[data-(node-canvas-drag|shift-held)/.test(rule));
    expect(states.length).toBeGreaterThan(3);
    expect(states.filter(rule => /\*/.test(rule))).toEqual([]);
  });

  it('follows Shift at the key, and draws no node for it', () => {
    show(PLAIN, { dragLock: true });
    drawnNodes.mockClear();
    shift(true);
    expect(shiftMarked()).toBe(true);
    shift(false);
    expect(shiftMarked()).toBe(false);
    expect(drawnNodes).not.toHaveBeenCalled();
  });

  it('forgets a Shift let go in another window', () => {
    const { page } = show(PLAIN, { dragLock: true });
    shift(true);
    fireEvent.blur(window);
    expect(shiftMarked()).toBe(false);
    fireEvent.pointerMove(page.getByTestId('a'), { shiftKey: true });
    expect(shiftMarked()).toBe(true);
    fireEvent.pointerMove(canvas(), { shiftKey: false });
    expect(shiftMarked()).toBe(false);
  });
});
