/**
 * The corner resize (UI.md, "The corner resize"): one handler for the six resizable
 * nodes. The content follows the drag, a size per animation frame; the sheet is written once, on
 * release; the Hex view's reads wait for the size to settle.
 */
import React from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { i18n } from '@i18n';
import { registerOpTexts } from '@shared/tools/bitsmixer/ops';
import { WINDOW_BYTES } from '@/bitsmixer/features/hex/hex-windows';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { SETTLE_MS, useCornerResize, useSettled } from './use-corner-resize';
import { HexMonitorNode } from './hex-monitor-node';
import { InputNode } from './input-node';
import { ListInputNode } from './list-input-node';

void i18n;

// The windows asked of the engine, by offset
const asked: number[] = [];
jest.mock('@/bitsmixer/engine/runtime', () => ({
  ...jest.requireActual('@/bitsmixer/engine/runtime'),
  runtime: new Proxy(
    {},
    {
      get: (_t, k) =>
        k === 'ensureClient'
          ? () =>
              Promise.resolve({
                request: (_node: string, _port: string | undefined, offset: number) => {
                  asked.push(offset);
                  return { result: new Promise(() => undefined), cancel: () => undefined };
                },
              })
          : () => undefined,
    }
  ),
}));
jest.mock('@/bitsmixer/features/nodes/status/source-status', () => ({
  SourceStatus: () => null,
}));
jest.mock('@/bitsmixer/features/document/links', () => ({ parentDir: (p: string) => p }));
jest.mock('@features/node-canvas/nodes/base-node', () => ({
  BaseNode: (p: { children: React.ReactNode }) => <div>{p.children}</div>,
}));
jest.mock('@features/node-canvas/engine/engine-context', () => ({
  useNodeCanvasEngine: () => new Proxy({}, { get: () => () => undefined }),
  useNodeLayout: () => null,
}));

// Animation frames by hand: each flush runs the frames asked since the last
let frames: FrameRequestCallback[] = [];
const flushFrame = () =>
  act(() => {
    const run = frames;
    frames = [];
    for (const f of run) f(0);
  });

beforeAll(() => {
  registerOpTexts();
  // jsdom draws nothing: the views' canvases get no context
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});

beforeEach(() => {
  frames = [];
  asked.length = 0;
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation(f => {
    frames.push(f);
    return frames.length;
  });
  jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {
    frames = [];
  });
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
  useSourceStore.getState().reset();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const move = (x: number, y: number) =>
  act(() => {
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y, buttons: 1 }));
  });
const release = () =>
  act(() => {
    window.dispatchEvent(new MouseEvent('mouseup', { clientX: 0, clientY: 0 }));
  });

/** A node of 300 × 200 with the hook, its renders and the size it laid out each time */
function Harness({
  write,
  renders,
  maxHeight,
  grown,
}: {
  write: (id: string, w: number, h?: number) => void;
  renders: { w: number; h: number; resizing: boolean }[];
  maxHeight?: number;
  grown?: () => number;
}) {
  const r = useCornerResize(
    'n1',
    { width: 300, height: 200 },
    { width: 200, height: 100 },
    write,
    maxHeight,
    grown
  );
  renders.push({ w: r.width, h: r.height, resizing: r.resizing });
  return (
    <span
      data-testid="corner"
      data-dragged={r.heightDragged}
      onMouseDown={r.onResizeDown}
      onDoubleClick={r.onResizeReset}
    />
  );
}

describe('useCornerResize', () => {
  it('lays out a size per animation frame and writes the sheet once, on release', () => {
    const write = jest.fn();
    const renders: { w: number; h: number; resizing: boolean }[] = [];
    const { getByTestId } = render(<Harness write={write} renders={renders} />);
    fireEvent.mouseDown(getByTestId('corner'), { button: 0, clientX: 100, clientY: 100 });
    expect(renders.at(-1)).toEqual({ w: 300, h: 200, resizing: true });
    // Three moves in one frame: one render, at the last
    move(110, 105);
    move(120, 110);
    move(130, 115);
    const before = renders.length;
    flushFrame();
    expect(renders.length).toBe(before + 1);
    expect(renders.at(-1)).toEqual({ w: 330, h: 215, resizing: true });
    // The next frame, the next size; the sheet hasn't heard of any
    move(150, 140);
    flushFrame();
    expect(renders.at(-1)).toEqual({ w: 350, h: 240, resizing: true });
    expect(write).not.toHaveBeenCalled();
    // Smaller than the least: the least
    move(-500, -500);
    flushFrame();
    expect(renders.at(-1)).toEqual({ w: 200, h: 100, resizing: true });
    move(160, 150);
    release();
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith('n1', 360, 250);
    expect(renders.at(-1)?.resizing).toBe(false);
    // Nothing after release: no frame, no write
    move(400, 400);
    flushFrame();
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('held short (a node below): starts from the height shown, never past it, writes what showed', () => {
    const write = jest.fn();
    const renders: { w: number; h: number; resizing: boolean }[] = [];
    const { getByTestId } = render(<Harness write={write} renders={renders} maxHeight={150} />);
    fireEvent.mouseDown(getByTestId('corner'), { button: 0, clientX: 100, clientY: 100 });
    // Saved 200, shown 150: the drag starts at 150, so 20 px up is 130 at once
    expect(renders.at(-1)).toEqual({ w: 300, h: 150, resizing: true });
    move(100, 80);
    flushFrame();
    expect(renders.at(-1)).toEqual({ w: 300, h: 130, resizing: true });
    // Down past the room: held at what can show
    move(100, 400);
    flushFrame();
    expect(renders.at(-1)).toEqual({ w: 300, h: 150, resizing: true });
    move(100, 90);
    release();
    expect(write).toHaveBeenCalledWith('n1', 300, 140);
  });

  it('held short, a width-only drag leaves the height out; one with height writes the new one', () => {
    const write = jest.fn();
    const renders: { w: number; h: number; resizing: boolean }[] = [];
    const { getByTestId } = render(<Harness write={write} renders={renders} maxHeight={150} />);
    const corner = getByTestId('corner');
    // Saved 200, shown 150: only the width moves (a sub-pixel jitter in y included)
    fireEvent.mouseDown(corner, { button: 0, clientX: 100, clientY: 100 });
    move(160, 100.3);
    flushFrame();
    expect(renders.at(-1)).toEqual({ w: 360, h: 150, resizing: true });
    release();
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.lastCall).toEqual(['n1', 360]);
    // A press and release with no move: nothing written
    fireEvent.mouseDown(corner, { button: 0, clientX: 100, clientY: 100 });
    release();
    expect(write).toHaveBeenCalledTimes(1);
    // Width and height both: the height written is the one shown
    fireEvent.mouseDown(corner, { button: 0, clientX: 100, clientY: 100 });
    move(130, 70);
    release();
    expect(write).toHaveBeenCalledTimes(2);
    expect(write).toHaveBeenLastCalledWith('n1', 330, 120);
  });

  it('held under its least: the least still, and no write for a drag that ends where it began', () => {
    const write = jest.fn();
    const renders: { w: number; h: number; resizing: boolean }[] = [];
    const { getByTestId } = render(<Harness write={write} renders={renders} maxHeight={40} />);
    fireEvent.mouseDown(getByTestId('corner'), { button: 0, clientX: 100, clientY: 100 });
    expect(renders.at(-1)).toEqual({ w: 300, h: 100, resizing: true });
    move(100, 300);
    flushFrame();
    expect(renders.at(-1)?.h).toBe(100);
    // Released where it started: nothing changed, nothing written
    release();
    expect(write).not.toHaveBeenCalled();
  });

  it('an automatic height: a drag starts from the content’s, and only one of the height ends it', () => {
    const write = jest.fn();
    const renders: { w: number; h: number; resizing: boolean }[] = [];
    // The limit is 200, the content shows 120
    const { getByTestId } = render(<Harness write={write} renders={renders} grown={() => 120} />);
    const corner = getByTestId('corner');
    fireEvent.mouseDown(corner, { button: 0, clientX: 100, clientY: 100 });
    move(150, 100);
    flushFrame();
    // Sideways: the content still decides, up to its limit
    expect(renders.at(-1)).toEqual({ w: 350, h: 200, resizing: true });
    expect(corner.dataset.dragged).toBe('false');
    release();
    expect(write.mock.lastCall).toEqual(['n1', 350]);
    fireEvent.mouseDown(corner, { button: 0, clientX: 100, clientY: 100 });
    move(100, 105);
    flushFrame();
    expect(renders.at(-1)).toEqual({ w: 300, h: 125, resizing: true });
    expect(corner.dataset.dragged).toBe('true');
    move(100, 90);
    release();
    expect(write.mock.lastCall).toEqual(['n1', 300, 110]);
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('writes nothing for a press with no move, or a hand’s tremor', () => {
    const write = jest.fn();
    const { getByTestId } = render(<Harness write={write} renders={[]} />);
    for (const [x, y] of [
      [100, 100],
      [101, 102],
    ]) {
      fireEvent.mouseDown(getByTestId('corner'), { button: 0, clientX: 100, clientY: 100 });
      move(x, y);
      release();
    }
    expect(write).not.toHaveBeenCalled();
  });

  it.each([
    ['an automatic height', { grown: () => 120 }],
    ['a height held short', { maxHeight: 150 }],
  ])('%s: a drag sideways may drift, and one that turns down moves it', (_, props) => {
    const write = jest.fn();
    const { getByTestId } = render(<Harness write={write} renders={[]} {...props} />);
    const corner = getByTestId('corner');
    for (const [x, y] of [
      [180, 102],
      [250, 86],
    ]) {
      fireEvent.mouseDown(corner, { button: 0, clientX: 100, clientY: 100 });
      move(x, y);
      release();
      expect(write.mock.lastCall).toEqual([
        'n1',
        200 + x,
        ...(y === 86 ? [expect.any(Number)] : []),
      ]);
    }
    fireEvent.mouseDown(corner, { button: 0, clientX: 100, clientY: 100 });
    move(250, 89);
    release();
    expect(write.mock.lastCall).toEqual(['n1', 450]);
  });

  it('writes once to the sheet store by default: one change, one undo step', () => {
    const id = useSheetStore.getState().addNode({ kind: 'monitor.hex' }, { x: 0, y: 0 });
    const node = useSheetStore.getState().nodes.find(n => n.id === id) as BmUiNode;
    const changes: unknown[] = [];
    const off = useSheetStore.subscribe(s => changes.push(s.nodes));
    function Hex() {
      const n = useSheetStore(s => s.nodes.find(x => x.id === id)) as BmUiNode & {
        width: number;
        height: number;
      };
      const r = useCornerResize(id, { width: n.width, height: n.height }, { width: 1, height: 1 });
      return <span data-testid="corner" data-w={r.width} onMouseDown={r.onResizeDown} />;
    }
    const { getByTestId } = render(<Hex />);
    fireEvent.mouseDown(getByTestId('corner'), { button: 0, clientX: 0, clientY: 0 });
    for (let i = 1; i <= 20; i++) {
      move(i * 5, i * 3);
      flushFrame();
    }
    expect(changes).toHaveLength(0);
    release();
    off();
    expect(changes).toHaveLength(1);
    const after = useSheetStore.getState().nodes.find(n => n.id === id) as typeof node & {
      width: number;
      height: number;
    };
    expect(after.width).toBe((node as typeof after).width + 100);
    expect(after.height).toBe((node as typeof after).height + 60);
    expect(getByTestId('corner').dataset.w).toBe(String(after.width));
  });
});

describe.each([
  { kind: 'input' as const, Node: InputNode, field: '[data-bm-input-face]' },
  { kind: 'input.list' as const, Node: ListInputNode, field: '[data-bm-list-field]' },
])('the corner of a $kind', ({ kind, Node, field }) => {
  function shown() {
    const id = useSheetStore.getState().addNode({ kind }, { x: 0, y: 0 });
    const now = () =>
      useSheetStore.getState().nodes.find(n => n.id === id) as BmUiNode & {
        width?: number;
        height?: number;
      };
    const Drawn = Node as unknown as React.ComponentType<{ node: BmUiNode }>;
    function Shown() {
      return <Drawn node={useSheetStore(s => s.nodes.find(n => n.id === id)) as BmUiNode} />;
    }
    const { container } = render(<Shown />);
    const corner = container.querySelector('[aria-label^="Drag to resize"]') as HTMLElement;
    const drag = (x: number, y: number) => {
      fireEvent.mouseDown(corner, { button: 0, clientX: 0, clientY: 0 });
      move(x, y);
      release();
    };
    expect(container.querySelector(field)).not.toBeNull();
    return { now, corner, drag };
  }

  it('dragged sideways changes the width alone', () => {
    const { now, drag } = shown();
    drag(80, 2);
    expect(now()).toMatchObject({ width: 680 });
    expect(now()).not.toHaveProperty('height');
  });

  it('dragged down gives a height, which a double click takes back', () => {
    const { now, corner, drag } = shown();
    drag(80, 100);
    expect(now().height).toBeGreaterThanOrEqual(100);
    const before = now();
    drag(-80, 0);
    expect(now()).toMatchObject({ width: 600, height: before.height });
    fireEvent.doubleClick(corner);
    expect(now()).toMatchObject({ width: 600 });
    expect(now()).not.toHaveProperty('height');
    const after = now();
    fireEvent.doubleClick(corner);
    expect(now()).toBe(after);
  });
});

describe('useSettled', () => {
  function Settled({ value, moving, seen }: { value: number; moving: boolean; seen: number[] }) {
    seen.push(useSettled(value, moving));
    return null;
  }

  it('keeps the value from before the drag until it stays still, and catches up on release', () => {
    jest.useFakeTimers();
    const seen: number[] = [];
    const { rerender } = render(<Settled value={10} moving={false} seen={seen} />);
    rerender(<Settled value={11} moving seen={seen} />);
    rerender(<Settled value={12} moving seen={seen} />);
    act(() => {
      jest.advanceTimersByTime(SETTLE_MS - 10);
    });
    rerender(<Settled value={13} moving seen={seen} />);
    expect(seen.at(-1)).toBe(10);
    // A pause in the drag: the size it stopped at
    act(() => {
      jest.advanceTimersByTime(SETTLE_MS);
    });
    expect(seen.at(-1)).toBe(13);
    rerender(<Settled value={14} moving seen={seen} />);
    expect(seen.at(-1)).toBe(13);
    // Released: at once
    rerender(<Settled value={15} moving={false} seen={seen} />);
    expect(seen.at(-1)).toBe(15);
  });
});

describe('the Hex view during a drag', () => {
  // Three windows: a view whose rows reach past the first window wants the third too (the one
  // after what's visible)
  const SIZE = 3 * WINDOW_BYTES;

  function hexOnValue() {
    const input = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
    const hex = useSheetStore.getState().addNode({ kind: 'monitor.hex' }, { x: 400, y: 0 });
    expect(
      useSheetStore.getState().connect({ node: input, port: 'out' }, { node: hex, port: 'in' })
    ).toBe(true);
    useEngineStore.getState().setResult(input, {
      head: new Uint8Array(16),
      size: SIZE,
      known: SIZE,
      state: 'done',
    });
    // The node as the sheet has it: its saved size reaches the view on release
    function Live() {
      const node = useSheetStore(s => s.nodes.find(n => n.id === hex)) as BmUiNode;
      return (
        <HexMonitorNode
          {...({
            node,
            spacePressed: false,
            hoveredPointId: null,
            activePortKey: null,
            invalidPorts: new Set(),
            onDragStart: () => undefined,
            onConnectionMouseDown: () => undefined,
          } as unknown as React.ComponentProps<typeof HexMonitorNode>)}
        />
      );
    }
    const view = render(<Live />);
    return { view, hex };
  }

  const settle = async () => {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  };

  it('lays out the new rows at once, and asks for their windows only after the drag', async () => {
    const { view, hex } = hexOnValue();
    await settle();
    // The first window is visible, the second the one after it
    expect([...new Set(asked)].sort((a, b) => a - b)).toEqual([0, WINDOW_BYTES]);
    asked.length = 0;
    const corner = view.container.querySelector<HTMLElement>('[aria-label="Drag to resize"]');
    expect(corner).not.toBeNull();
    const body = view.container.querySelector<HTMLElement>('[data-bm-hex-canvas]')
      ?.parentElement as HTMLElement;
    fireEvent.mouseDown(corner as HTMLElement, { button: 0, clientX: 0, clientY: 0 });
    // A drag far enough for more than 4,096 rows (a window): its rows take two windows
    for (let i = 1; i <= 60; i++) {
      move(0, i * 1400);
      flushFrame();
      await settle();
    }
    // The view is laid out at the new height every frame…
    expect(parseFloat(body.style.height)).toBeGreaterThan(80000);
    // …and nothing was asked while dragging
    expect(asked).toEqual([]);
    release();
    await settle();
    // On release: the third window, after the two now visible
    expect(asked).toContain(2 * WINDOW_BYTES);
    const saved = useSheetStore.getState().nodes.find(n => n.id === hex) as { height?: number };
    expect(saved.height).toBeGreaterThan(80000);
  });

  it('asks after a pause in the drag, not before', async () => {
    jest.useFakeTimers();
    const { view } = hexOnValue();
    await settle();
    asked.length = 0;
    const corner = view.container.querySelector<HTMLElement>('[aria-label="Drag to resize"]');
    fireEvent.mouseDown(corner as HTMLElement, { button: 0, clientX: 0, clientY: 0 });
    move(0, 84000);
    flushFrame();
    await settle();
    act(() => {
      jest.advanceTimersByTime(SETTLE_MS / 2);
    });
    await settle();
    expect(asked).toEqual([]);
    act(() => {
      jest.advanceTimersByTime(SETTLE_MS);
    });
    await settle();
    expect(asked).toContain(2 * WINDOW_BYTES);
    release();
  });
});
