import { anchorText } from '@ui/controls/hint-tooltip/hint-test-utils';
/**
 * Output names on strips (UI.md, "The strip"): a node drawing two or more outputs names each
 * before its value; a node drawing one says only its value. Every op with several outputs has a
 * name short enough for its strip.
 */
import React from 'react';
import { render } from '@testing-library/react';
import { i18n } from '@i18n';
import { allOps, outputName, registerOpTexts } from '@shared/tools/bitsmixer/ops';
import { OUTPUT_NAME_MAX } from '@shared/tools/bitsmixer/op-spec';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { OpNode } from './op-node/op-node';
import { ChainNode } from './chain-node';

jest.mock('@features/node-canvas/nodes/base-node', () => ({
  BaseNode: (p: { children: React.ReactNode }) => <div>{p.children}</div>,
}));
jest.mock('@features/node-canvas/engine/engine-context', () => ({
  useNodeCanvasEngine: () => new Proxy({}, { get: () => () => undefined }),
  useNodeLayout: () => null,
}));
jest.mock('@ui/edit-popper', () => ({
  useEditPopper: () => ({ openEditPopper: () => undefined, closeEditPopper: () => undefined }),
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  ...jest.requireActual('@/bitsmixer/engine/runtime'),
  runtime: new Proxy(
    {},
    {
      get: (_t, k) => (k === 'ensureClient' ? () => new Promise(() => undefined) : () => undefined),
    }
  ),
}));
jest.mock('./status/source-status', () => ({
  SourceStatus: () => null,
}));
jest.mock('@/bitsmixer/features/document/links', () => ({ parentDir: (p: string) => p }));

void i18n;

beforeAll(() => {
  registerOpTexts();
  // A bypassed node's pass line measures its rows (jsdom lays nothing out)
  window.ResizeObserver = class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  };
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});

beforeEach(() => useSheetStore.getState().reset());

// An internal output is never drawn
const drawn = (op: ReturnType<typeof allOps>[number]) => op.outputs.filter(p => !p.internal);
const several = allOps().filter(op => drawn(op).length > 1);

describe('the names ops give their outputs', () => {
  it.each(several.map(op => [op.id, op] as const))('%s: each fits its strip', (_id, op) => {
    for (const port of drawn(op)) {
      const name = outputName(op.id, port.id);
      expect(name).not.toContain('tools.bitsmixer');
      expect({ port: port.id, name, fits: name.length <= OUTPUT_NAME_MAX }).toEqual({
        port: port.id,
        name,
        fits: true,
      });
    }
  });

  it('gives a short name only where the label is too long', () => {
    for (const op of allOps()) {
      for (const port of [...op.inputs, ...op.outputs]) {
        const key = `tools.bitsmixer.ops.${op.id}.ports.${port.id}`;
        if (!i18n.exists(`${key}.short`)) continue;
        expect(several).toContain(op);
        expect(op.outputs).toContain(port);
        expect(i18n.t(`${key}.label` as never).length).toBeGreaterThan(OUTPUT_NAME_MAX);
      }
    }
  });
});

/** The names drawn on the sheet's one node, top to bottom */
function names(node: React.ReactElement): string[] {
  const { container, unmount } = render(node);
  const found = [...container.querySelectorAll('[data-bm-output-name]')].map(
    e => e.textContent ?? ''
  );
  unmount();
  return found;
}

const frame = {
  spacePressed: false,
  hoveredPointId: null,
  activePortKey: null,
  invalidPorts: new Set<string>(),
  onDragStart: () => undefined,
  onConnectionMouseDown: () => undefined,
};

function opNames(op: string, change: Record<string, unknown> = {}): string[] {
  useSheetStore.getState().reset();
  const id = useSheetStore.getState().addNode({ kind: 'op', op, params: {} }, { x: 0, y: 0 });
  useSheetStore.setState(s => ({
    nodes: s.nodes.map(n => (n.id === id ? ({ ...n, ...change } as BmUiNode) : n)),
  }));
  const node = useSheetStore.getState().nodes[0] as never;
  const Node = OpNode as unknown as React.ComponentType<Record<string, unknown>>;
  return names(<Node node={node} {...frame} />);
}

describe('the names on an op node', () => {
  it('names every output of a node with several', () => {
    expect(opNames('token.jwt.decode')).toEqual([
      'Header',
      'Payload',
      'Raw payload',
      'Signature',
      'Signed input',
    ]);
    expect(opNames('pq.mldsa.verify')).toEqual(['Valid', 'Reason']);
    expect(opNames('parse.json.parse')).toEqual(['Tree', 'Comments']);
    expect(opNames('bytes.find.find')).toEqual(['Offsets', 'Matches', 'Count']);
  });

  it('names Query’s three, bypassed or not', () => {
    expect(opNames('record.path.query')).toEqual(['Count', 'Values', 'Matches']);
    expect(opNames('record.path.query', { bypass: true })).toEqual(['Count', 'Values', 'Matches']);
  });

  it('names nothing on a node drawing one output', () => {
    expect(opNames('encode.base64.encode')).toEqual([]);
    // AES's Tag is drawn for GCM only
    expect(opNames('cipher.aes.encrypt', { params: { mode: 'cbc' } })).toEqual([]);
    expect(opNames('cipher.aes.encrypt', { params: { mode: 'gcm' } })).toEqual([
      'Ciphertext',
      'Tag',
    ]);
  });
});

function chain(outs: string[]): BmUiNode {
  const definition = {
    id: `ch-${'1'.repeat(32)}`,
    defVersion: 1,
    hash: 'h',
    history: [],
    card: { name: 'Chain' },
    inputs: [],
    outputs: outs.map((_, k) => ({ port: `o${k + 1}`, node: `o${k + 1}` })),
    params: [],
    pair: null,
    sheet: {
      nodes: outs.map((name, k) => ({
        id: `o${k + 1}`,
        type: 'chainOutput',
        port: `o${k + 1}`,
        name,
        order: k,
        valueType: 'bytes',
        x: 0,
        y: 0,
      })),
      edges: [],
    },
    sources: [],
    view: { zoom: 1, pan: { x: 0, y: 0 } },
  } as unknown as ChainDoc;
  return {
    id: 'n1',
    kind: 'chain',
    x: 0,
    y: 0,
    raw: { id: 'n1', type: 'chain' },
    definition,
    params: {},
  } as unknown as BmUiNode;
}

describe('the names on a chain instance', () => {
  const draw = (outs: string[]) => {
    const node = chain(outs);
    useSheetStore.setState({ nodes: [node], edges: [] });
    const Node = ChainNode as unknown as React.ComponentType<Record<string, unknown>>;
    return render(<Node node={node} {...frame} />);
  };

  it('puts the chain’s own names before the values when there are several', () => {
    const { container } = draw(['Digest', 'A name far longer than a strip has room for']);
    const found = [...container.querySelectorAll('[data-bm-output-name]')];
    expect(found.map(e => e.textContent)).toEqual([
      'Digest',
      'A name far longer than a strip has room for',
    ]);
    // A cut name is whole on hover; each name is its strip's first part
    expect(anchorText(found[1], false)).toBe('A name far longer than a strip has room for');
    for (const e of found) {
      const strip = e.closest('[data-bm-result-node]');
      expect(strip?.firstElementChild).toBe(e);
      expect(strip?.textContent?.split(e.textContent ?? '')).toHaveLength(2);
    }
  });

  it('leaves a single output’s name after its value', () => {
    const { container } = draw(['Digest']);
    expect(container.querySelector('[data-bm-output-name]')).toBeNull();
    const strip = container.querySelector('[data-bm-result-node]');
    expect(strip?.lastElementChild?.textContent).toBe('Digest');
  });
});
