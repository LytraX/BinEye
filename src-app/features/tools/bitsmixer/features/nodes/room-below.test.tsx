/**
 * Inputs one under another (`useRoomBelow`) come to rest. A page tells of new sizes one node at a
 * time and React draws in between, so a node's size in the canvas's engine is often older than the
 * one on the page. The layout here is that page: a node is as high as its field and the rest of it.
 */
import { useRef } from 'react';
import { act, render } from '@testing-library/react';
import { i18n } from '@i18n';
import {
  NodeCanvasEngineProvider,
  useNodeCanvasEngine,
} from '@features/node-canvas/engine/engine-context';
import { NodeShell } from '@features/node-canvas/nodes/node-shell';
import { FIELD_LEAST } from '@shared/tools/bitsmixer/input-field-layout';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { FREE_ROOM_GAP } from './free-room';
import { useRoomBelow } from './input-node';
import { useCornerResize } from './use-corner-resize';

void i18n;

/** A node's height without its field: its header isn't whole pixels high */
const REST = 98.3;
const WIDTH = 420;

const heightOf = (el: Element): number => {
  if (el.matches('[data-bm-input-face]')) return parseFloat((el as HTMLElement).style.height);
  const face = el.querySelector('[data-bm-input-face]');
  return face ? REST + heightOf(face) : 0;
};

class PageObserver {
  static all = new Set<PageObserver>();
  private told = new Map<Element, number>();
  constructor(private readonly tell: () => void) {
    PageObserver.all.add(this);
  }
  observe(el: Element) {
    this.told.set(el, -1);
  }
  disconnect() {
    PageObserver.all.delete(this);
  }
  /** One frame's word of new sizes; whether there was any */
  static frame(): boolean {
    const due = [...PageObserver.all].filter(o =>
      [...o.told].some(([el, height]) => heightOf(el) !== height)
    );
    for (const o of due) for (const el of o.told.keys()) o.told.set(el, heightOf(el));
    for (const o of due) act(() => o.tell());
    return due.length > 0;
  }
}

let engine: ReturnType<typeof useNodeCanvasEngine>;
function Engine() {
  engine = useNodeCanvasEngine();
  return null;
}

function Field({ id, y, wants }: { id: string; y: number; wants: number }) {
  const body = useRef<HTMLDivElement>(null);
  const room = useRoomBelow(id, body);
  const { height } = useCornerResize(id, { width: WIDTH, height: wants }, { width: 0, height: 0 });
  return (
    <NodeShell node={{ id, x: 20, y }}>
      <div ref={body}>
        <div data-bm-input-face={id} style={{ height: Math.min(height, room) }} />
      </div>
    </NodeShell>
  );
}

const heights = () =>
  [...document.querySelectorAll('[data-bm-input-face]')].map(el => heightOf(el));

function settle(most = 20): number {
  for (let frames = 0; frames < most; frames++) if (!PageObserver.frame()) return frames;
  throw new Error(`the heights still change after ${most} frames: ${heights().join(', ')}`);
}

const place = (nodes: { id: string; y: number; wants: number }[]) => {
  useSheetStore.setState({ nodes: nodes.map(({ id }) => ({ id })) as never });
  return render(
    <NodeCanvasEngineProvider>
      <Engine />
      {nodes.map(n => (
        <Field key={n.id} {...n} />
      ))}
    </NodeCanvasEngineProvider>
  );
};

const own = {
  observer: globalThis.ResizeObserver,
  height: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight'),
  width: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth'),
};
beforeAll(() => {
  globalThis.ResizeObserver = PageObserver as never;
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return Math.round(heightOf(this));
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get: () => WIDTH,
  });
});
afterAll(() => {
  globalThis.ResizeObserver = own.observer;
  if (own.height) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', own.height);
  if (own.width) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', own.width);
});

const PITCH = 220;
const FITS = PITCH - FREE_ROOM_GAP - Math.round(REST);
const column = (n: number, wants = 160) =>
  Array.from({ length: n }, (_, i) => ({ id: `n${i}`, y: 20 + i * PITCH, wants }));

it.each([2, 3, 4, 6])('%i Inputs under each other take their room and rest', n => {
  place(column(n));
  settle();
  expect(heights()).toEqual([...Array<number>(n - 1).fill(FITS), 160]);
});

it('a node moved away gives its room, moved back takes it', () => {
  place(column(4));
  settle();
  act(() => engine.setNodePositions([{ id: 'n2', x: 1000, y: 460 }]));
  settle();
  expect(heights()).toEqual([FITS, 160, 160, 160]);
  act(() => engine.setNodePositions([{ id: 'n2', x: 20, y: 460 }]));
  settle();
  expect(heights()).toEqual([FITS, FITS, FITS, 160]);
});

it('a field that grows takes no more than its room', () => {
  const r = place(column(3, 40));
  settle();
  expect(heights()).toEqual([40, 40, 40]);
  r.unmount();
  place(column(3, 111));
  settle();
  expect(heights()).toEqual([FITS, FITS, 111]);
});

it('a height in parts of a pixel rests too', () => {
  const heightsFor = Array.from({ length: 21 }, (_, i) => FITS - 1 + i / 10).map(wants => {
    const r = place(column(2, wants));
    settle();
    const now = heights();
    r.unmount();
    return { wants, now };
  });
  for (const { wants, now } of heightsFor)
    expect(now).toEqual([Math.min(FITS, Math.round(wants)), Math.round(wants)]);
});

it('columns of any places and heights rest, no field over the node below it', () => {
  let seed = 1;
  const random = (n: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return (seed >> 8) % n;
  };
  for (let sheet = 0; sheet < 60; sheet++) {
    let y = 0;
    const nodes = Array.from({ length: 2 + random(5) }, (_, i) => {
      y += 150 + random(250);
      return { id: `n${i}`, y, wants: 60 + random(300) };
    });
    const r = place(nodes);
    settle();
    const room = (i: number) => (nodes[i + 1]?.y ?? Infinity) - nodes[i].y;
    expect(heights()).toEqual(
      nodes.map(({ wants }, i) =>
        Math.min(wants, Math.max(FIELD_LEAST, room(i) - FREE_ROOM_GAP - Math.round(REST)))
      )
    );
    r.unmount();
  }
});
