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
import { TEMPLATE_OP, templateProblem } from '@shared/tools/bitsmixer/projection/template';
import type { SlotSyntax } from '@shared/tools/bitsmixer/projection/text-slots';
import type { OpNode } from '@shared/tools/bitsmixer/projection/sheet';
import { nodeToDoc } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { opText } from '@shared/tools/bitsmixer/ops';
import { EditPopper } from '@ui/edit-popper/edit-popper';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { applyHistory, flushHistory, resetHistory } from '@/bitsmixer/stores/history';
import { useParamDrafts } from '@/bitsmixer/stores/param-drafts';
import { goTo, openInstance } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { templateRemovedWires } from '@shared/tools/bitsmixer/edit/template-edits';
import { TemplateField } from './template-editor';
import { TemplateSlotRow } from './template-slots';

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

it('writes a text it has sent no second time, over what another wrote since', () => {
  const id = store().addNode({ kind: 'op', op: TEMPLATE_OP }, { x: 0, y: 0 });
  const view = render(field(id));
  const a = area(view.container);
  fireEvent.focus(a);
  fireEvent.change(a, { target: { value: 'mine' } });
  act(() => jest.advanceTimersByTime(600));
  expect(node(id).params.template).toBe('mine');
  act(() => void store().editTemplate(id, 'theirs'));
  fireEvent.blur(a);
  expect(node(id).params.template).toBe('theirs');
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

/** A refused template's words in a syntax, as the editor says them */
function wordsIn(text: string, syntax: SlotSyntax): string {
  const p = templateProblem(text, syntax);
  if (!p) throw new Error(`${syntax} takes ${text}`);
  return opText(TEMPLATE_OP, `errors.${p.error}`, p.values);
}

it('greys a syntax that refuses the text, its words saying why; picking it changes nothing', () => {
  jest.useRealTimers();
  const id = store().addNode({ kind: 'op', op: TEMPLATE_OP }, { x: 0, y: 0 });
  store().editTemplate(id, '${a} {b');
  flushHistory();
  const before = store().nodes;
  const view = render(field(id));
  fireEvent.click(
    view.container.querySelector('[data-bm-check-chip="template-syntax"]') as HTMLElement
  );
  const choice = (s: SlotSyntax) =>
    document.body.querySelector(`[data-bm-check-choice="${s}"]`) as HTMLElement;
  // The braces' syntax reads {b as a slot never closed: greyed, its words instead of its literals
  expect(choice('brace').getAttribute('aria-disabled')).toBe('true');
  expect(choice('brace').textContent).toContain(wordsIn('${a} {b', 'brace'));
  expect(choice('brace').textContent).not.toContain('write braces');
  for (const s of ['dollar', 'shell', 'mustache', 'percent'] as const)
    expect(choice(s).hasAttribute('aria-disabled')).toBe(false);

  fireEvent.click(choice('brace'));
  expect(store().nodes).toBe(before);
  expect(node(id).params.syntax ?? 'dollar').toBe('dollar');
  // Still open: nothing was picked
  expect(choice('brace')).not.toBeNull();
  // A syntax that takes it switches
  fireEvent.click(choice('percent'));
  expect(node(id).params.syntax).toBe('percent');

  // The pointer over a greyed choice doesn't make it the active one, and the keys pass over it:
  // from Percent, up is Mustache, then Shell
  view.rerender(field(id));
  fireEvent.click(
    view.container.querySelector('[data-bm-check-chip="template-syntax"]') as HTMLElement
  );
  const menu = document.body.querySelector('[data-bm-check-menu="template-syntax"]') as HTMLElement;
  fireEvent.pointerMove(choice('brace'));
  fireEvent.keyDown(menu, { key: 'ArrowUp' });
  fireEvent.keyDown(menu, { key: 'ArrowUp' });
  fireEvent.keyDown(menu, { key: 'Enter' });
  expect(node(id).params.syntax).toBe('shell');
  view.unmount();
});

it('reads a kept text again in a new syntax: its words, or it is sent when the syntax takes it', () => {
  const id = store().addNode({ kind: 'op', op: TEMPLATE_OP }, { x: 0, y: 0 });
  store().editTemplate(id, '${a}');
  flushHistory();
  const view = render(field(id));
  const a = area(view.container);
  const kept = () => useParamDrafts.getState().drafts[id]?.template ?? null;

  // Refused in the dollar syntax (a slot with no name), kept after leaving
  fireEvent.focus(a);
  fireEvent.change(a, { target: { value: '${a} } ${1x}' } });
  fireEvent.blur(a);
  expect(kept()).toBe(wordsIn('${a} } ${1x}', 'dollar'));

  // The braces' syntax takes ${a} (the node's text) but not the kept one (a } that closes no
  // slot): its own words now
  act(() => {
    store().setTemplateSyntax(id, 'brace');
  });
  view.rerender(<TemplateField nodeId={id} value="${a}" syntax="brace" height={120} />);
  expect(kept()).toBe(wordsIn('${a} } ${1x}', 'brace'));
  expect(kept()).not.toBe(wordsIn('${a} } ${1x}', 'dollar'));
  expect(view.container.querySelector('[data-bm-template-problem]')?.textContent).toBe(kept());
  expect(node(id).params.template).toBe('${a}');

  // The percent signs' syntax takes it: sent, nothing kept
  act(() => {
    store().setTemplateSyntax(id, 'percent');
  });
  view.rerender(<TemplateField nodeId={id} value="${a}" syntax="percent" height={120} />);
  expect(node(id).params.template).toBe('${a} } ${1x}');
  expect(kept()).toBeNull();
  view.unmount();
});

it('switches the syntax and sends a kept text it takes as one undo step', () => {
  const id = store().addNode({ kind: 'op', op: TEMPLATE_OP }, { x: 0, y: 0 });
  store().editTemplate(id, '${a}');
  flushHistory();
  const view = render(field(id));
  const a = area(view.container);
  const kept = () => useParamDrafts.getState().drafts[id]?.template ?? null;
  // Refused in the dollar syntax, kept after leaving
  fireEvent.focus(a);
  fireEvent.change(a, { target: { value: '${a} } ${1x}' } });
  fireEvent.blur(a);
  act(() => jest.advanceTimersByTime(600));
  flushHistory();
  expect(kept()).not.toBeNull();

  // Percent signs, picked from the chip: they take the kept text, sent with the switch
  fireEvent.click(
    view.container.querySelector('[data-bm-check-chip="template-syntax"]') as HTMLElement
  );
  fireEvent.click(document.body.querySelector('[data-bm-check-choice="percent"]') as HTMLElement);
  // A browser closes the step (microtasks) before the effects of the next render run
  flushHistory();
  view.rerender(field(id));
  act(() => jest.advanceTimersByTime(600));
  flushHistory();
  expect(node(id).params.syntax).toBe('percent');
  expect(node(id).params.template).toBe('${a} } ${1x}');
  expect(kept()).toBeNull();

  // One undo brings back both: the dollar syntax and the text before
  expect(applyHistory('undo')).toBe(true);
  expect(node(id).params.syntax ?? 'dollar').toBe('dollar');
  expect(node(id).params.template).toBe('${a}');
  // and one redo both again
  expect(applyHistory('redo')).toBe(true);
  expect(node(id).params.syntax).toBe('percent');
  expect(node(id).params.template).toBe('${a} } ${1x}');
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

it('keeps a template’s CR LF line ends when a character is typed, and Enter types its kind', () => {
  const id = store().addNode({ kind: 'op', op: TEMPLATE_OP }, { x: 0, y: 0 });
  store().editTemplate(id, 'Dear ${name},\r\nThanks\r\n');
  flushHistory();
  const view = render(field(id));
  const a = area(view.container);
  // The area holds LF alone, as a browser's does
  expect(a.value).toBe('Dear ${name},\nThanks\n');
  fireEvent.focus(a);
  fireEvent.change(a, { target: { value: 'Dear ${name},\nThanks\n!' } });
  act(() => jest.advanceTimersByTime(600));
  expect(node(id).params.template).toBe('Dear ${name},\r\nThanks\r\n!');
  fireEvent.change(a, { target: { value: 'Dear ${name},\nThanks\n!\n' } });
  act(() => jest.advanceTimersByTime(600));
  expect(node(id).params.template).toBe('Dear ${name},\r\nThanks\r\n!\r\n');
  view.unmount();
});

it('gives a deleted CR LF back as it was on the field’s own undo and redo', () => {
  const id = store().addNode({ kind: 'op', op: TEMPLATE_OP }, { x: 0, y: 0 });
  store().editTemplate(id, 'a\r\nb\nc');
  flushHistory();
  const view = render(field(id));
  const a = area(view.container);
  const input = (inputType: string, value: string, from: number, to: number) => {
    a.setSelectionRange(from, to);
    fireEvent(a, new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType }));
    Reflect.set(HTMLTextAreaElement.prototype, 'value', value, a);
    // The caret where the edit left it: after a delete, where the selection started
    a.setSelectionRange(from, from);
    fireEvent.change(a);
    act(() => jest.advanceTimersByTime(600));
  };
  act(() => a.focus());
  // The CR LF selected and deleted, then Ctrl+Z in the field: CR LF again, not Enter's kind
  input('deleteContentBackward', 'ab\nc', 1, 2);
  expect(node(id).params.template).toBe('ab\nc');
  input('historyUndo', 'a\nb\nc', 0, 0);
  expect(node(id).params.template).toBe('a\r\nb\nc');
  input('historyRedo', 'ab\nc', 0, 0);
  expect(node(id).params.template).toBe('ab\nc');
  view.unmount();
});

it('shows a composition as it is typed and keeps it through a re-render: one step, one commit', () => {
  const id = store().addNode({ kind: 'op', op: TEMPLATE_OP }, { x: 0, y: 0 });
  store().editTemplate(id, 'Hi ${name}');
  flushHistory();
  const view = render(field(id));
  const a = area(view.container);
  // Composing, the area draws its own text over its layer, which steps aside
  const composing = () => view.container.querySelector('[data-bm-composing]') !== null;
  fireEvent.focus(a);
  act(() => {
    a.setSelectionRange(2, 2);
    a.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
  });
  const compose = (u: string) =>
    act(() => {
      const opts = { bubbles: true, cancelable: true, isComposing: true };
      a.dispatchEvent(
        new InputEvent('beforeinput', { ...opts, inputType: 'insertCompositionText', data: u })
      );
      Reflect.set(HTMLTextAreaElement.prototype, 'value', 'Hi' + u + ' ${name}', a);
      a.setSelectionRange(2 + u.length, 2 + u.length);
      a.dispatchEvent(
        new InputEvent('input', { ...opts, inputType: 'insertCompositionText', data: u })
      );
    });
  compose('に');
  compose('日本');
  // The half-typed text is drawn (by the area itself), and the text after it moves
  expect(composing()).toBe(true);
  expect(a.value).toBe('Hi日本 ${name}');
  // A re-render in the middle (the node's props drawn again, the old text given): the area keeps
  // the composing text
  view.rerender(field(id));
  act(() => jest.advanceTimersByTime(600));
  expect(a.value).toBe('Hi日本 ${name}');
  expect(node(id).params.template).toBe('Hi ${name}');
  compose('日本語');
  act(() => {
    a.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '日本語' }));
  });
  expect(composing()).toBe(false);
  act(() => jest.advanceTimersByTime(600));
  expect(node(id).params.template).toBe('Hi日本語 ${name}');
  expect(marks(view.container)).toEqual(['slot ${name}']);
  // One step: one undo gives the text before it back
  expect(applyHistory('undo')).toBe(true);
  expect(node(id).params.template).toBe('Hi ${name}');
  view.unmount();
});

it('drops a composition over a text changed from elsewhere meanwhile, and writes that text once', () => {
  const id = store().addNode({ kind: 'op', op: TEMPLATE_OP }, { x: 0, y: 0 });
  store().editTemplate(id, 'one');
  flushHistory();
  const view = render(field(id));
  const a = area(view.container);
  fireEvent.focus(a);
  act(() => {
    a.setSelectionRange(3, 3);
    a.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    Reflect.set(HTMLTextAreaElement.prototype, 'value', 'oneか', a);
    a.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
  });
  // The sheet's text changes meanwhile: not written while the composition lasts
  act(() => {
    store().editTemplate(id, 'two');
  });
  view.rerender(field(id));
  expect(a.value).toBe('oneか');
  act(() => {
    a.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'か' }));
  });
  expect(a.value).toBe('two');
  act(() => jest.advanceTimersByTime(600));
  expect(node(id).params.template).toBe('two');
  view.unmount();
});

it('a slot’s name typed is kept by a press elsewhere', async () => {
  const id = store().addNode({ kind: 'op', op: TEMPLATE_OP }, { x: 0, y: 0 });
  store().editTemplate(id, 'Hi ${name}');
  render(
    <>
      <TemplateSlotRow
        nodeId={id}
        rule={{ name: 'name' }}
        syntax="dollar"
        wiredType={undefined}
        typeView={null}
        labelRef={null}
      />
      <EditPopper />
    </>
  );
  fireEvent.click(screen.getByRole('button', { name: /name/ }));
  fireEvent.click(screen.getByRole('option'));
  // The next frame
  await act(() => jest.advanceTimersByTimeAsync(20));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'other' } });
  fireEvent.pointerDown(document.body);
  fireEvent.mouseUp(document.body);
  expect(node(id).params.template).toBe('Hi ${other}');
});
