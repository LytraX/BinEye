/**
 * The Template node's editor: its text highlighted in the node's syntax, a refusal marked where it
 * is and said under it, typing sent at a pause as one undo step but never a text that takes a
 * wired slot away (that waits for the editor to be left), and inside a chain's definition the row
 * menu with Show on the chain greyed and why.
 */
import '@i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { hashChain } from '@shared/format/bitsmixer/chains';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { TEMPLATE_OP } from '@shared/tools/bitsmixer/projection/template';
import type { OpNode } from '@shared/tools/bitsmixer/projection/sheet';
import { nodeToDoc } from '@/bitsmixer/features/document/manifest-glue';
import { opText } from '@/bitsmixer/engine/ops';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { applyHistory, flushHistory, resetHistory } from '@/bitsmixer/stores/history';
import { goTo, openInstance } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { templateRemovedWires } from '@/bitsmixer/stores/template-edits';
import { TemplateField } from './template-editor';

const store = useSheetStore.getState;
const node = (id: string) => store().nodes.find(n => n.id === id) as OpNode;

function field(id: string, readOnly = false) {
  const n = node(id);
  return (
    <TemplateField
      nodeId={id}
      value={n.params.template as string}
      syntax={(n.params.syntax as 'dollar' | undefined) ?? 'dollar'}
      height={120}
      readOnly={readOnly}
    />
  );
}

const area = (root: HTMLElement) =>
  root.querySelector('[data-bm-template-text]') as HTMLTextAreaElement;
const marks = (root: HTMLElement) =>
  [...root.querySelectorAll('[data-bm-template-mark]')].map(
    m => m.getAttribute('data-bm-template-mark') + ' ' + m.textContent
  );

beforeEach(() => {
  goTo(0);
  store().reset();
  resetHistory();
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

it('highlights the slots and escapes, and marks a refusal where it is, with its words', () => {
  const id = store().addNode({ kind: 'op', op: TEMPLATE_OP }, { x: 0, y: 0 });
  store().editTemplate(id, 'Hi ${name}, $${literal} and ${name}');
  flushHistory();
  const view = render(field(id));
  expect(marks(view.container)).toEqual(['slot ${name}', 'escape $${', 'slot ${name}']);

  fireEvent.focus(area(view.container));
  fireEvent.change(area(view.container), { target: { value: 'Hi ${name}, ${1x} and ${y' } });
  expect(marks(view.container)).toEqual(['slot ${name}', 'problem ${1x}']);
  expect(view.container.querySelector('[data-bm-template-problem]')?.textContent).toBe(
    opText(TEMPLATE_OP, 'errors.slotName', { position: '13' })
  );
  // Refused: never sent, at a pause or on leaving
  act(() => jest.advanceTimersByTime(600));
  fireEvent.blur(area(view.container));
  expect(node(id).params.template).toBe('Hi ${name}, $${literal} and ${name}');
  view.unmount();
});

it('sends the text at a pause, one undo step; one that drops a wired slot waits for leaving', () => {
  const id = store().addNode({ kind: 'op', op: TEMPLATE_OP }, { x: 0, y: 0 });
  store().editTemplate(id, '${a} ${b}');
  const input = store().addNode({ kind: 'input' }, { x: 0, y: 0 });
  store().connect({ node: input, port: 'out' }, { node: id, port: 'slot:b' });
  flushHistory();
  const view = render(field(id));
  const a = area(view.container);
  fireEvent.focus(a);
  fireEvent.change(a, { target: { value: '${a} ${b}!' } });
  act(() => jest.advanceTimersByTime(600));
  expect(node(id).params.template).toBe('${a} ${b}!');

  // Taking ${b} away: not at the pause, its wire still there
  fireEvent.change(a, { target: { value: '${a}!' } });
  act(() => jest.advanceTimersByTime(600));
  expect(node(id).params.template).toBe('${a} ${b}!');
  expect(store().edges.some(e => e.to.node === id)).toBe(true);
  // Left: sent, the wire gone and said
  fireEvent.blur(a);
  act(() => jest.advanceTimersByTime(600));
  expect(node(id).params.template).toBe('${a}!');
  expect(store().edges.some(e => e.to.node === id)).toBe(false);
  expect(templateRemovedWires.get(node(id).params)).toBe(1);
  expect(applyHistory('undo')).toBe(true);
  expect(node(id).params.template).toBe('${a} ${b}!');
  expect(store().edges.some(e => e.to.node === id)).toBe(true);
  view.unmount();
});

it('shows the syntax on its edge, its slots in that syntax', () => {
  const id = store().addNode({ kind: 'op', op: TEMPLATE_OP }, { x: 0, y: 0 });
  store().setTemplateSyntax(id, 'mustache');
  store().editTemplate(id, '{{ user }} {a}');
  flushHistory();
  const n = node(id);
  const view = render(
    <TemplateField nodeId={id} value={n.params.template as string} syntax="mustache" height={80} />
  );
  expect(marks(view.container)).toEqual(['slot {{ user }}']);
  expect(
    view.container.querySelector('[data-bm-check-chip="template-syntax"]')?.textContent
  ).toContain('{{…}}');
  view.unmount();
});

it('says each syntax’s literals in its menu, the doubled braces too', () => {
  jest.useRealTimers();
  const id = store().addNode({ kind: 'op', op: TEMPLATE_OP }, { x: 0, y: 0 });
  const view = render(field(id));
  fireEvent.click(
    view.container.querySelector('[data-bm-check-chip="template-syntax"]') as HTMLElement
  );
  const menu = document.body.textContent ?? '';
  expect(menu).toContain('$${ writes a literal ${');
  expect(menu).toContain('{{ and }} write braces');
  expect(menu).toContain('%% writes a literal %');
  view.unmount();
});

it('inside a chain’s definition, its row menu greys Show on the chain and says why', () => {
  jest.useRealTimers();
  const id = store().addNode({ kind: 'op', op: TEMPLATE_OP }, { x: 0, y: 0 });
  const inner = nodeToDoc(node(id));
  const d = {
    id: `ch-${'d'.repeat(32)}`,
    defVersion: 1,
    hash: '',
    history: [],
    card: { name: 'Greet' },
    inputs: [],
    outputs: [{ port: 'o1', node: 'c2' }],
    params: [],
    pair: null,
    sheet: {
      nodes: [
        inner,
        {
          id: 'c2',
          type: 'chainOutput',
          port: 'o1',
          name: 'Out',
          order: 0,
          valueType: 'text',
          x: 400,
          y: 0,
        },
      ],
      edges: [{ from: { node: id, port: 'out' }, to: { node: 'c2', port: 'in' } }],
    },
    sources: [],
    view: { zoom: 1, pan: { x: 0, y: 0 } },
  } as unknown as ChainDoc;
  const chain = { ...d, hash: hashChain(d) };
  useChainsStore.getState().setVersions({ versions: [chain], bases: {} });
  useSheetStore.setState({
    nodes: [
      {
        id: 'n1',
        kind: 'chain' as const,
        x: 0,
        y: 0,
        raw: { id: 'n1', type: 'chain', chain: chain.id, hash: chain.hash, params: {}, x: 0, y: 0 },
        definition: chain,
        params: {},
      },
    ],
    edges: [],
  });
  expect(openInstance('n1')).toBe(true);
  const shown = node(id);
  const view = render(
    <TemplateField
      nodeId={id}
      value={shown.params.template as string}
      syntax="dollar"
      height={80}
      promotable={shown}
    />
  );
  fireEvent.contextMenu(area(view.container), { clientX: 20, clientY: 20 });
  const item = screen.getByText('Show on the chain').closest('[aria-disabled]');
  expect(item?.getAttribute('aria-disabled')).toBe('true');
  expect(
    screen.getByText('The slots come from the template, so it stays inside the chain')
  ).toBeTruthy();
  view.unmount();
  goTo(0);
});
