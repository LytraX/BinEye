/**
 * The Query field's default with a focused field and a late format. *Query…* in the
 * Tree view's bar focuses a new node's field before the record's trailer has come: the field
 * showed JSON's `$` and, focused, kept it once the format said XML or HTML. The engine-facing
 * hooks are stand-ins here: the record's trailer (set by each test), the engine's check (`$` is
 * refused on XML and HTML, as `checkXPath` and `checkCss` refuse it) and the count.
 */
import '@i18n';
import { act, fireEvent, render } from '@testing-library/react';
import { FORMAT } from '@shared/tools/bitsmixer/record/record';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { usePinDrafts } from '@/bitsmixer/stores/pin-drafts';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import { COMMIT_MS, QueryField, committedText, queryShown } from './query-field';

let mockTrailer: { format: number } | null = null;
let mockCount: unknown = { state: 'value', count: 1 };

jest.mock('@/bitsmixer/features/tree/use-record', () => ({
  useRecord: () => ({
    trailer: mockTrailer,
    stale: false,
    version: 0,
    item: () => null,
    bytes: () => null,
    want: () => undefined,
  }),
}));
jest.mock('@/bitsmixer/features/tree/use-path-check', () => ({
  usePathCheck: (node: string) => {
    const { usePinDrafts: drafts } = jest.requireActual('@/bitsmixer/stores/pin-drafts');
    const d = drafts(
      (s: { drafts: Record<string, { text: string; language: string }> }) => s.drafts[node]
    );
    if (!d) return { state: 'idle' };
    if (d.text.trim().startsWith('$') && d.language !== 'jsonpath') {
      return {
        state: 'invalid',
        text: d.text,
        position: 1,
        key: 'record.path.check.errors.xpathJsonPathRoot',
        values: { position: '1' },
      };
    }
    return { state: 'valid', text: d.text };
  },
}));
jest.mock('./use-query-count', () => ({
  QUERY_OP: 'record.path.query',
  useQueryCount: () => mockCount,
}));
jest.mock('./use-query-matches', () => ({ useQueryMatches: () => undefined }));

const OPS: Record<string, string> = {
  html: 'parse.html.parse',
  xml: 'parse.xml.parse',
  json: 'parse.json.parse',
};

/** A parser wired into a new Query node: the Query's id */
function sheet(kind: keyof typeof OPS): string {
  const s = useSheetStore.getState();
  for (const n of [...s.nodes]) s.removeNode(n.id);
  const p = s.addNode({ kind: 'op', op: OPS[kind] }, { x: 0, y: 0 });
  const q = s.addNode({ kind: 'op', op: 'record.path.query' }, { x: 400, y: 0 });
  useSheetStore.getState().connect({ node: p, port: 'out' }, { node: q, port: 'in' });
  return q;
}

/** An element the case knows is there */
function must<T>(e: T | null): T {
  if (e === null) throw new Error('not there');
  return e;
}

/** A node's expression parameter (an op node's) */
function expressionOf(n: BmUiNode | undefined): BmParam | undefined {
  return n?.kind === 'op' ? n.params?.expression : undefined;
}

const paramOf = (q: string) => expressionOf(useSheetStore.getState().nodes.find(n => n.id === q));

/** The field as the node draws it: the parameter from the store */
function Harness({ q }: { q: string }) {
  // The expression is a string parameter (op.json)
  const p = useSheetStore(s => expressionOf(s.nodes.find(n => n.id === q)));
  return <QueryField nodeId={q} value={typeof p === 'string' ? p : ''} wiredText={null} active />;
}

const FORMATS = { html: FORMAT.html, xml: FORMAT.xml, json: FORMAT.json };
const ROOTS = { html: '/', xml: '/', json: '$' };

beforeEach(() => {
  jest.useFakeTimers();
  mockTrailer = null;
  mockCount = { state: 'value', count: 1 };
});

afterEach(() => {
  jest.useRealTimers();
});

describe('queryShown and committedText (129 fix 1)', () => {
  it('shows no root while the format is unknown, the format’s root once known', () => {
    expect(queryShown('', null)).toBe('');
    expect(queryShown('', FORMAT.html)).toBe('/');
    expect(queryShown('', FORMAT.json)).toBe('$');
    expect(queryShown('//a', null)).toBe('//a');
  });

  it('never commits a text the user didn’t change', () => {
    expect(committedText('$', false)).toBeNull();
    expect(committedText('/', false)).toBeNull();
    expect(committedText('', false)).toBeNull();
    expect(committedText('  ', true)).toBe('');
    expect(committedText('//a', true)).toBe('//a');
  });
});

describe.each(['html', 'xml', 'json'] as const)(
  'a new Query on %s, focused before the format',
  kind => {
    it('keeps the parameter "" and shows the root once the trailer comes', () => {
      const q = sheet(kind);
      const view = render(<Harness q={q} />);
      const input = must(
        view.container.querySelector<HTMLInputElement>(`[data-bm-query-input="${q}"]`)
      );
      // *Query…*: focused, the text selected, before the trailer
      act(() => {
        input.focus();
        input.select();
      });
      expect(input.value).toBe('');
      expect(input.placeholder).toBe('The record’s root');

      // The trailer comes while the field has the focus
      mockTrailer = { format: FORMATS[kind] };
      view.rerender(<Harness q={q} />);
      expect(input.value).toBe(ROOTS[kind]);
      expect(view.container.querySelector('[data-bm-query-status]')).toBeNull();
      act(() => {
        jest.advanceTimersByTime(COMMIT_MS * 3);
      });
      expect(paramOf(q)).toBe('');
      expect(usePinDrafts.getState().drafts[q]).toBeUndefined();

      // Enter: nothing the user changed, nothing committed
      fireEvent.keyDown(input, { key: 'Enter' });
      act(() => {
        jest.advanceTimersByTime(COMMIT_MS * 3);
      });
      expect(paramOf(q)).toBe('');
      view.unmount();
    });

    it('keeps it "" through a blur too, and follows the format after', () => {
      const q = sheet(kind);
      const view = render(<Harness q={q} />);
      const input = must(
        view.container.querySelector<HTMLInputElement>(`[data-bm-query-input="${q}"]`)
      );
      act(() => input.focus());
      mockTrailer = { format: FORMATS[kind] };
      view.rerender(<Harness q={q} />);
      act(() => input.blur());
      act(() => {
        jest.advanceTimersByTime(COMMIT_MS * 3);
      });
      expect(paramOf(q)).toBe('');
      expect(input.value).toBe(ROOTS[kind]);
      view.unmount();
    });

    it('commits what the user types', () => {
      mockTrailer = { format: FORMATS[kind] };
      const q = sheet(kind);
      const view = render(<Harness q={q} />);
      const input = must(
        view.container.querySelector<HTMLInputElement>(`[data-bm-query-input="${q}"]`)
      );
      const typed = kind === 'json' ? '$.a' : '//a';
      act(() => input.focus());
      fireEvent.change(input, { target: { value: typed } });
      act(() => {
        jest.advanceTimersByTime(COMMIT_MS * 3);
      });
      expect(paramOf(q)).toBe(typed);
      view.unmount();
    });
  }
);

describe('a stored $ on an HTML or XML record (129 fix 1)', () => {
  it.each(['html', 'xml'] as const)(
    '%s: the error says how, and Reset expression puts the root back',
    kind => {
      mockTrailer = { format: FORMATS[kind] };
      mockCount = {
        state: 'error',
        error: { key: 'record.path.query.errors.xpathJsonPathRoot', values: { position: '1' } },
      };
      const q = sheet(kind);
      useSheetStore.getState().setParam(q, 'expression', '$');
      const view = render(<Harness q={q} />);
      // Not changed silently
      expect(paramOf(q)).toBe('$');
      const status = view.container.querySelector('[data-bm-query-status="json-root"]');
      expect(status?.textContent).toContain('Reset expression goes back to the root, /');
      fireEvent.click(must(view.container.querySelector('[data-bm-query-reset]')));
      expect(paramOf(q)).toBe('');
      view.unmount();
    }
  );
});

describe('the completion’s keys and clicks (129 fix 1)', () => {
  // CSS pseudo-classes on HTML: options with no data to read
  const listShown = () => document.querySelector('[data-bm-query-completion]');
  const typeInto = (input: HTMLInputElement, value: string) => {
    fireEvent.change(input, { target: { value, selectionStart: value.length } });
    input.setSelectionRange(value.length, value.length);
  };
  function setup() {
    mockTrailer = { format: FORMAT.html };
    const q = sheet('html');
    const view = render(<Harness q={q} />);
    const input = must(
      view.container.querySelector<HTMLInputElement>(`[data-bm-query-input="${q}"]`)
    );
    act(() => input.focus());
    typeInto(input, 'li:first-c');
    view.rerender(<Harness q={q} />);
    return { q, view, input };
  }

  it.each(['Enter', 'Tab'])(
    '%s accepts the highlighted option, closes the list, and the draft is checked',
    key => {
      const { q, view, input } = setup();
      expect(listShown()).not.toBeNull();
      fireEvent.keyDown(input, { key });
      expect(input.value).toBe('li:first-child');
      expect(listShown()).toBeNull();
      expect(document.activeElement).toBe(input);
      // Checked: the draft goes to the engine's check, then becomes the parameter
      expect(usePinDrafts.getState().drafts[q]?.text).toBe('li:first-child');
      act(() => {
        jest.advanceTimersByTime(COMMIT_MS * 3);
      });
      expect(paramOf(q)).toBe('li:first-child');
      // Enter with the list closed: confirm and leave
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(document.activeElement).not.toBe(input);
      view.unmount();
    }
  );

  it('a click accepts the option and closes the list', () => {
    const { view, input } = setup();
    fireEvent.click(must(document.querySelector('[data-bm-completion=":first-child"]')));
    expect(input.value).toBe('li:first-child');
    expect(listShown()).toBeNull();
    view.unmount();
  });

  it('Escape closes the list and leaves the text, the field focused; the next Escape is the field’s', () => {
    const { q, view, input } = setup();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(listShown()).toBeNull();
    expect(input.value).toBe('li:first-c');
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input.value).toBe('/');
    // Escape drops the text: nothing committed by the blur it ends with
    act(() => {
      jest.advanceTimersByTime(COMMIT_MS * 3);
    });
    expect(paramOf(q)).toBe('');
    view.unmount();
  });
});

it('says "no value" for a wire that brings none, never the root', () => {
  mockTrailer = { format: FORMAT.json };
  const q = sheet('json');
  const field = (wiredEmpty: boolean) => (
    <QueryField nodeId={q} value="" wiredText="" wiredEmpty={wiredEmpty} active={false} />
  );
  const { container, rerender } = render(field(true));
  const words = () => must(container.querySelector('input')).placeholder;
  expect(words()).toBe('no value');
  // Its value is on its way
  rerender(field(false));
  expect(words()).toBe('');
});

it('keeps the error of the node that gives the expression out of its own line', () => {
  mockTrailer = { format: FORMAT.json };
  mockCount = { state: 'error', error: { key: 'engine.errors.base64Char', values: {} } };
  const q = sheet('json');
  const field = (wiredEmpty: boolean) => (
    <QueryField nodeId={q} value="" wiredText="" wiredEmpty={wiredEmpty} active />
  );
  const { container, rerender } = render(field(false));
  const error = () => container.querySelector('[data-bm-query-count="error"]');
  expect(error()).not.toBeNull();
  rerender(field(true));
  expect(error()).toBeNull();
});

it('shows no error of a node before it, and its own', () => {
  const q = sheet('json');
  const parser = useSheetStore.getState().nodes[0].id;
  const shown = (node: string) => {
    mockCount = { state: 'error', error: { key: 'engine.errors.base64Char', values: {}, node } };
    const { container, unmount } = render(<Harness q={q} />);
    const at = container.querySelector('[data-bm-query-count="error"]') !== null;
    unmount();
    return at;
  };
  expect([shown(parser), shown(q)]).toEqual([false, true]);
});
