/**
 * The Hex view fits its width (UI.md, "The hex monitor"): 16 bytes a row when the
 * 16-byte layout fits, else 8, the Input's editor's rule (`fitHexLayout`); its least and default
 * sizes from that layout; at 8, its rows, offsets and windows; its place kept when a drag crosses
 * the boundary.
 */
import React from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { i18n } from '@i18n';
import { registerOpTexts } from '@shared/tools/bitsmixer/ops';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import {
  HEX_MONITOR_DEFAULT_SIZE,
  HEX_MONITOR_MIN_SIZE,
} from '@shared/tools/bitsmixer/edit/node-sizes';
import { type BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { hexFieldLayout } from '@shared/tools/bitsmixer/input-field-layout';
import { HexMonitorNode } from '@/bitsmixer/features/nodes/hex-monitor-node';
import { fitHexLayout } from './hex-render';
import { HEX_CHAR_WIDTH, hexLayout, hexWidth } from '@shared/tools/bitsmixer/hex-layout';
import { SCROLLBAR_WIDTH } from './hex-view';
import { bytesView, WINDOW_BYTES } from './hex-windows';

void i18n;

const CW = 7.03125; // Cascadia Mono 12 px, as Chrome Beta measures it at 100 %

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
                request: (_n: string, _p: string | undefined, offset: number, length: number) => {
                  asked.push(offset);
                  // Every byte is its offset's low byte, so a row's hex says where it is
                  const bytes = new Uint8Array(length);
                  for (let i = 0; i < length; i++) bytes[i] = (offset + i) & 255;
                  return {
                    result: Promise.resolve({ bytes, size: 3 * 65536 }),
                    cancel: () => undefined,
                  };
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

let frames: FrameRequestCallback[] = [];
const flushFrame = () =>
  act(() => {
    const run = frames;
    frames = [];
    for (const f of run) f(0);
  });

beforeAll(() => {
  registerOpTexts();
  // A 2D context that draws nothing but measures as Chrome does: the view keeps the rows it drew
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
    return new Proxy(
      {},
      {
        get: (_t, k) =>
          k === 'measureText' ? () => ({ width: CW }) : k === 'canvas' ? this : () => undefined,
        set: () => true,
      }
    );
  } as never;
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

afterEach(() => jest.restoreAllMocks());

describe('the 16 or 8 rule', () => {
  it('is 16 from the width the 16-byte layout needs, 8 a hair under it', () => {
    // 8 offset digits: 10 + 48 + 1 + 1 + 16 = 76 characters and 10 px each side
    const need = hexWidth(hexLayout(8, 16), CW);
    expect(need).toBeCloseTo(20 + 76 * CW, 6);
    expect(Math.round(need * 10) / 10).toBe(554.4);
    expect(fitHexLayout(need, 8, CW).rowBytes).toBe(16);
    expect(fitHexLayout(need - 0.01, 8, CW).rowBytes).toBe(8);
    // More digits need more: a 9-digit offset (a value past 4 GiB)
    expect(fitHexLayout(need, 9, CW).rowBytes).toBe(8);
  });

  it('is the Input editor’s rule too', () => {
    // The editor's width includes its scrollbar; its offsets have 4 digits under 64 KiB
    const need = hexWidth(hexLayout(4, 16), CW) + SCROLLBAR_WIDTH;
    expect(hexFieldLayout(100, need, 240, CW).layout.rowBytes).toBe(16);
    expect(hexFieldLayout(100, need - 1, 240, CW).layout.rowBytes).toBe(8);
  });

  it('gives the least and the default size, at the widest character, up to 10 digits', () => {
    const frame = SCROLLBAR_WIDTH + 2;
    expect(HEX_MONITOR_MIN_SIZE.width).toBe(
      Math.ceil(hexWidth(hexLayout(10, 8), HEX_CHAR_WIDTH) + frame)
    );
    expect(HEX_MONITOR_MIN_SIZE.width).toBe(358);
    // The default shows 16
    expect(fitHexLayout(HEX_MONITOR_DEFAULT_SIZE.width - frame, 10, HEX_CHAR_WIDTH).rowBytes).toBe(
      16
    );
    // The least shows 8, whole
    expect(fitHexLayout(HEX_MONITOR_MIN_SIZE.width - frame, 10, HEX_CHAR_WIDTH).rowBytes).toBe(8);
    expect(hexWidth(hexLayout(10, 8), HEX_CHAR_WIDTH)).toBeLessThanOrEqual(
      HEX_MONITOR_MIN_SIZE.width - frame
    );
  });

  it('reads by bytes, whatever the row width', () => {
    expect(bytesView(0, 40 * 16)).toEqual({ firstRow: 0, rows: 40 });
    // 8 rows of 8 from byte 24: bytes 24 to 87, the windows' rows 1 to 5
    expect(bytesView(24, 64)).toEqual({ firstRow: 1, rows: 5 });
  });
});

describe('the Hex view at 8', () => {
  const SIZE = 3 * WINDOW_BYTES;

  function hexAt(width: number) {
    const input = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
    const hex = useSheetStore.getState().addNode({ kind: 'monitor.hex' }, { x: 400, y: 0 });
    useSheetStore.getState().connect({ node: input, port: 'out' }, { node: hex, port: 'in' });
    useSheetStore.getState().resizeNode(hex, width, 320);
    useEngineStore.getState().setResult(input, {
      head: new Uint8Array(16),
      size: SIZE,
      known: SIZE,
      state: 'done',
    });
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
    const canvas = () =>
      view.container.querySelector('[data-bm-hex-canvas]') as HTMLCanvasElement & {
        bmRows?: { offset: number; hex: string }[];
      };
    return { view, hex, canvas };
  }
  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      await act(async () => {
        await Promise.resolve();
      });
    }
  };
  const move = (x: number) =>
    act(() => {
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: 0, buttons: 1 }));
    });

  it('draws rows of 8 at the least width, their offsets 8 apart, and asks the same windows', async () => {
    const { canvas } = hexAt(HEX_MONITOR_MIN_SIZE.width);
    await settle();
    const rows = canvas().bmRows ?? [];
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.slice(0, 3)).toEqual([
      { offset: 0, hex: '0001020304050607' },
      { offset: 8, hex: '08090a0b0c0d0e0f' },
      { offset: 16, hex: '1011121314151617' },
    ]);
    // The windows: the first (visible) and the second (after it), as at 16
    expect([...new Set(asked)].sort((a, b) => a - b)).toEqual([0, WINDOW_BYTES]);
  });

  it('keeps the first byte shown when a drag crosses the boundary, both ways', async () => {
    const { view, canvas } = hexAt(700);
    await settle();
    expect(canvas().bmRows?.[0].hex).toHaveLength(32);
    const root = canvas().parentElement as HTMLElement;
    // 37 rows down at 16: the first byte shown is 592
    for (let i = 0; i < 37; i++) fireEvent.keyDown(root, { key: 'ArrowDown' });
    await settle();
    expect(canvas().bmRows?.[0].offset).toBe(592);
    const corner = view.container.querySelector('[aria-label="Drag to resize"]') as HTMLElement;
    fireEvent.mouseDown(corner, { button: 0, clientX: 0, clientY: 0 });
    // Narrower than 16 need: rows of 8, 592 still first
    move(-300);
    flushFrame();
    await settle();
    expect(canvas().bmRows?.[0]).toMatchObject({ offset: 592 });
    expect(canvas().bmRows?.[0].hex).toHaveLength(16);
    // Back over the boundary: rows of 16, 592 still first
    move(0);
    flushFrame();
    await settle();
    expect(canvas().bmRows?.[0]).toMatchObject({ offset: 592 });
    expect(canvas().bmRows?.[0].hex).toHaveLength(32);
    // At 8, one row down: 600 first; at 16 its row is the one from 592, which holds it
    move(-300);
    flushFrame();
    act(() => {
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: -300, clientY: 0 }));
    });
    await settle();
    fireEvent.keyDown(root, { key: 'ArrowDown' });
    await settle();
    expect(canvas().bmRows?.[0].offset).toBe(600);
    fireEvent.mouseDown(corner, { button: 0, clientX: 0, clientY: 0 });
    move(300);
    flushFrame();
    await settle();
    expect(canvas().bmRows?.[0].offset).toBe(592);
  });

  it('opens a saved Hex view narrower than the least at the least, writing nothing', async () => {
    const input = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
    void input;
    const hex = useSheetStore.getState().addNode({ kind: 'monitor.hex' }, { x: 0, y: 0 });
    // As an old document gives it: under the least (the store's own resize would clamp it)
    useSheetStore.setState(s => ({
      nodes: s.nodes.map(n => (n.id === hex ? { ...n, width: 300, height: 100 } : n)),
    }));
    const before = useSheetStore.getState().nodes;
    const node = before.find(n => n.id === hex) as BmUiNode;
    const view = render(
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
    await settle();
    const body = view.container.querySelector('[aria-label="Drag to resize"]')
      ?.parentElement as HTMLElement;
    expect(body.style.height).toBe(`${HEX_MONITOR_MIN_SIZE.height}px`);
    expect(useSheetStore.getState().nodes).toBe(before);
  });
});
