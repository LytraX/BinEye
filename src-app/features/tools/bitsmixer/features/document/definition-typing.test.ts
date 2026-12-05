/**
 * A constant typed inside a chain's definition is a change of the document at once, as typing on a
 * sheet is: the prompt before New or Open sees it, and New writes it before the document goes. The
 * desktop host and the engine's client are played here: the working copy records every manifest
 * written to it.
 */
import { i18n } from '@i18n';
import { hashChain } from '@shared/format/bitsmixer/chains';
import { parseManifest, type ChainDoc, type ManifestDoc } from '@shared/format/bitsmixer';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { goTo, openInstance } from '@/bitsmixer/stores/open-chain';
import { historyTyping, resetHistory } from '@/bitsmixer/stores/history';

void i18n;

const written: ManifestDoc[] = [];

jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  ...jest.requireActual('@shared/tools/bitsmixer/client/desktop'),
  hasDesktopHost: () => true,
  hostMatch: () => Promise.resolve('same'),
  docFile: jest.fn((_w: unknown, req: { op: string }) =>
    Promise.resolve(req.op === 'work' ? { ok: true, file: 'w1' } : { ok: true })
  ),
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: {
    ensureClient: () =>
      Promise.resolve({
        docCreate: () => Promise.resolve(),
        docClose: () => Promise.resolve(),
        closeFile: () => Promise.resolve(),
        docSave: (_doc: string, spec: { manifest: string }) => {
          const parsed = parseManifest(spec.manifest);
          if (!parsed.success) throw new Error('unreadable manifest');
          written.push(parsed.manifest);
          return Promise.resolve({ written: spec.manifest.length, fileSize: 1, entries: [] });
        },
      }),
  },
}));
jest.mock('./links', () => ({
  focusCheck: jest.fn(),
  installFocusChecks: jest.fn(),
  linkedRuntime: jest.fn(),
  relink: jest.fn(),
  resolveAll: jest.fn(() => Promise.resolve()),
  setTrusted: jest.fn(),
}));
jest.mock('./vscode-host', () => ({ request: jest.fn(), onAsk: jest.fn() }));
jest.mock('./web-storage', () => ({ getHandle: jest.fn() }));

import { Documents } from './document';

const xy = (x = 0) => ({ x, y: 0 });

/** A chain whose input goes straight to its output */
function passThrough(): ChainDoc {
  const d = {
    id: `ch-${'a'.repeat(32)}`,
    defVersion: 1,
    hash: '',
    history: [],
    card: { name: 'Pass' },
    inputs: [{ port: 'i1', node: 'c1' }],
    outputs: [{ port: 'o1', node: 'c2' }],
    params: [],
    pair: null,
    sheet: {
      nodes: [
        {
          id: 'c1',
          type: 'chainInput',
          port: 'i1',
          name: 'In',
          order: 0,
          valueType: 'bytes',
          ...xy(),
        },
        {
          id: 'c2',
          type: 'chainOutput',
          port: 'o1',
          name: 'Out',
          order: 0,
          valueType: 'bytes',
          ...xy(400),
        },
      ],
      edges: [{ from: { node: 'c1', port: 'out' }, to: { node: 'c2', port: 'in' } }],
    },
    sources: [],
    view: { zoom: 1, pan: xy() },
  } as unknown as ChainDoc;
  return { ...d, hash: hashChain(d) };
}

async function started(): Promise<Documents> {
  const d = new Documents();
  d.start();
  await d.flush();
  return d;
}

/** Inside an instance of the chain, an Input added: its source */
function inputInsideDefinition(): string {
  const chain = passThrough();
  const chains = useChainsStore.getState();
  chains.setVersions({ versions: [chain], bases: {} });
  useSheetStore.setState(s => ({
    nodes: [
      ...s.nodes,
      {
        id: 'n1',
        kind: 'chain' as const,
        ...xy(),
        raw: { id: 'n1', type: 'chain', chain: chain.id, hash: chain.hash, params: {}, ...xy() },
        definition: chain,
        params: {},
      },
    ],
  }));
  expect(openInstance('n1')).toBe(true);
  const id = useSheetStore.getState().addNode({ kind: 'input' }, xy());
  return (useSheetStore.getState().nodes.find(n => n.id === id) as { source: string }).source;
}

/** "ABC" typed into an Input's field */
function typeInto(source: string): void {
  useSourceStore.getState().put(source, {
    ref: { id: source, kind: 'data', kindVersion: 1, mode: 'inline', form: 'hex', value: '414243' },
    state: 'ready',
    value: { hex: '414243' },
    size: 3,
  });
}

const typedIn = (m: ManifestDoc) =>
  (m.chains ?? []).some(c =>
    ((c as ChainDoc).sources ?? []).some(s => (s as { value?: string }).value === '414243')
  );

describe('typing inside a chain’s definition', () => {
  beforeEach(() => {
    written.length = 0;
    goTo(0);
    // No session of an earlier test's to reopen
    localStorage.clear();
  });

  it('is a change the prompt before New sees at once', async () => {
    const d = await started();
    const source = inputInsideDefinition();
    // The Input's own commit written, and the document saved meanwhile
    await d.flush();
    useDocStore.getState().set({ dirty: false });
    expect(d.unsavedChanges()).toBe(false);
    typeInto(source);
    // Before the definition's commit and before the working copy is written
    expect(useDocStore.getState().dirty).toBe(false);
    expect(d.unsavedChanges()).toBe(true);
    d.retire();
  });

  it('is written by New before the document goes', async () => {
    const d = await started();
    const source = inputInsideDefinition();
    await d.flush();
    typeInto(source);
    written.length = 0;
    await d.newDocument();
    expect(written.some(typedIn)).toBe(true);
    d.retire();
  });
});

it('counts and writes a pending UUID seed when leaving a clean document', async () => {
  localStorage.clear();
  const d = await started();
  try {
    const sheet = useSheetStore.getState;
    const id = sheet().addNode({ kind: 'op', op: 'generate.uuid.make' }, xy());
    const value = () => sheet().nodes.find(n => n.kind === 'op' && n.id === id);
    const original = '01'.repeat(16);
    const typed = '23'.repeat(16);
    sheet().setParam(id, 'seed', original);
    await d.flush();
    resetHistory();
    useDocStore.getState().set({ dirty: false });
    expect(d.unsavedChanges()).toBe(false);

    const row = document.createElement('span');
    row.setAttribute('data-bm-param', 'seed');
    const editor = row.appendChild(document.createElement('textarea'));
    historyTyping(editor, () => sheet().setParam(id, 'seed', typed));
    expect(value()).toMatchObject({ params: { seed: original } });
    expect(d.unsavedChanges()).toBe(true);
    expect(value()).toMatchObject({ params: { seed: typed } });

    const latest = '45'.repeat(16);
    historyTyping(editor, () => sheet().setParam(id, 'seed', latest));
    written.length = 0;
    await d.newDocument();
    expect(
      written.some(manifest =>
        manifest.sheets.some(s =>
          s.nodes.some(
            n => n.type === 'op' && n.id === id && (n.params as { seed?: string }).seed === latest
          )
        )
      )
    ).toBe(true);
  } finally {
    d.retire();
  }
});
