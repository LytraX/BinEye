/**
 * The Input's Text mode and line ends (UI.md, "Line ends in Text mode"): an edit keeps the line
 * ends the user didn't type; Enter and a paste type the chosen kind; Convert rewrites them all as
 * one undo step. A seeded model test drives the real field (typing, Enter, deletes, pastes, the
 * chip's menu, the sheet's undo and redo) on LF, CRLF, CR and mixed texts, and checks the source's
 * bytes against a plain model after every step.
 */
import { act, fireEvent, render } from '@testing-library/react';
import { i18n } from '@i18n';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSourceStore, type SourceRuntime } from '@/bitsmixer/stores/source-store';
import { applyHistory, flushHistory, resetHistory } from '@/bitsmixer/stores/history';
import { inlineBytes } from '@shared/tools/bitsmixer/projection/inline-data';
import { InputField } from './input-field';
import { lookOf } from './input-value';
import { defaultEnter, editLineEnds, type LineEnd } from './line-ends';

void i18n;

jest.mock('@/bitsmixer/features/document/links', () => ({ parentDir: (p: string) => p }));
jest.mock('@/bitsmixer/features/document/web-storage', () => ({
  getHandle: () => Promise.resolve(null),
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

beforeAll(() => {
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
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
  useSourceStore.getState().reset();
  resetHistory();
});

const BYTES: Record<LineEnd, string> = { lf: '\n', crlf: '\r\n', cr: '\r' };
const hexOf = (s: string) =>
  Array.from(new TextEncoder().encode(s), x => x.toString(16).padStart(2, '0')).join('');

/** An Input in Text mode over this text (inline, as hex), on the sheet */
function field(full: string) {
  const hex = hexOf(full);
  useSourceStore.getState().put('src-1', {
    ref: {
      id: 'src-1',
      kind: 'data',
      kindVersion: 1,
      mode: 'inline',
      form: 'hex',
      view: 'text',
      value: hex,
    },
    state: 'ready',
    value: { hex },
    size: hex.length / 2,
  } as unknown as SourceRuntime);
  const id = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
  useSheetStore.setState(st => ({
    nodes: st.nodes.map(n => (n.id === id ? ({ ...n, source: 'src-1' } as typeof n) : n)),
  }));
  flushHistory();
  resetHistory();
  const r = render(<InputField nodeId={id} sourceId="src-1" width={300} maxHeight={200} />);
  const area = () => r.container.querySelector('textarea') as HTMLTextAreaElement;
  return { ...r, area };
}

function sourceRef() {
  const id = useSheetStore.getState().nodes.find(n => n.kind === 'input') as { source?: string };
  return useSourceStore.getState().sources[id.source ?? 'src-1']?.ref;
}

function sourceHex(): string {
  const bytes = inlineBytes(sourceRef() as Parameters<typeof inlineBytes>[0]);
  return Array.from(bytes ?? new Uint8Array(0), x => x.toString(16).padStart(2, '0')).join('');
}

/** The textarea's own value setter: a value set past React's tracker, as a browser sets it */
function setValue(area: HTMLTextAreaElement, value: string) {
  Reflect.set(HTMLTextAreaElement.prototype, 'value', value, area);
}

/**
 * The area's text replaced from `from` to `to` by `text`, as typing or a paste does (LF only): the
 * browser's beforeinput with the selection typed over (`collapsed`: the caret at `to` alone, as
 * Backspace has it), the new value, the caret after it, and the change
 */
function edit(
  area: HTMLTextAreaElement,
  from: number,
  to: number,
  text: string,
  collapsed = false
) {
  const before = area.value;
  const after = before.slice(0, from) + text + before.slice(to);
  act(() => {
    area.focus();
    area.setSelectionRange(collapsed ? to : from, to);
    area.dispatchEvent(new Event('beforeinput', { bubbles: true, cancelable: true }));
    setValue(area, after);
    area.setSelectionRange(from + text.length, from + text.length);
    fireEvent.change(area);
  });
}

/** A pick in the line-ends chip's menu, by real clicks */
function pick(container: HTMLElement, value: string) {
  const chip = container.querySelector('[data-bm-check-chip="line-ends"]') as HTMLElement;
  expect(chip).not.toBeNull();
  act(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.mouseDown(chip);
    fireEvent.click(chip);
  });
  const item = document.querySelector(`[data-bm-check-choice="${value}"]`) as HTMLElement;
  expect(item).not.toBeNull();
  act(() => {
    fireEvent.click(item);
  });
  // The history closes a step in a microtask, which a synchronous test never reaches
  act(() => flushHistory());
}

function chipText(container: HTMLElement): string | null {
  return (
    container
      .querySelector('[data-bm-check-chip="line-ends"]')
      ?.textContent?.replace('▾', '')
      .trim() ?? null
  );
}

describe('the Input field keeps line ends through an edit', () => {
  it('a character typed at the end of a CRLF text keeps every CRLF', () => {
    // "a\r\nb\r\n"
    const { area } = field('a\r\nb\r\n');
    // The textarea's value holds LF only, as a browser's does
    expect(area().value).toBe('a\nb\n');
    edit(area(), 4, 4, 'c');
    expect(sourceHex()).toBe('610d0a620d0a63');
  });

  it('Enter in a CRLF text types CRLF; with Enter set to LF it types LF, and the text is Mixed', () => {
    const { area, container } = field('one\r\ntwo');
    expect(chipText(container)).toBe('CRLF');
    edit(area(), 3, 3, '\n');
    expect(sourceHex()).toBe(hexOf('one\r\n\r\ntwo'));
    flushHistory();
    pick(container, 'enter:lf');
    expect(lookOf(sourceRef()).enter).toBe('lf');
    edit(area(), 0, 0, '\n');
    expect(sourceHex()).toBe(hexOf('\none\r\n\r\ntwo'));
    expect(chipText(container)).toBe('Mixed');
  });

  it('an Enter typed beside a line end is the new one: the old one keeps its bytes', () => {
    const { area, container } = field('a\rb');
    flushHistory();
    pick(container, 'enter:crlf');
    // Enter after the a: the caret says the new line end is the first
    edit(area(), 1, 1, '\n');
    expect(sourceHex()).toBe(hexOf('a\r\n\rb'));
    // Enter before the b: the new line end is the second
    edit(area(), 3, 3, '\n');
    expect(sourceHex()).toBe(hexOf('a\r\n\r\r\nb'));
  });

  it('a paste’s line ends become what Enter types', () => {
    const { area } = field('x\r\ny');
    // The browser hands the textarea a paste's CR LF and CR as LF
    edit(area(), 1, 1, '1\n2\n');
    expect(sourceHex()).toBe(hexOf('x1\r\n2\r\n\r\ny'));
  });

  it('Convert all is one undo step, and undo gives the bytes back', () => {
    const { container } = field('a\nb\r\nc\rd');
    expect(chipText(container)).toBe('Mixed');
    pick(container, 'convert:crlf');
    expect(sourceHex()).toBe(hexOf('a\r\nb\r\nc\r\nd'));
    expect(chipText(container)).toBe('CRLF');
    act(() => {
      applyHistory('undo');
    });
    expect(sourceHex()).toBe(hexOf('a\nb\r\nc\rd'));
    act(() => {
      applyHistory('redo');
    });
    expect(sourceHex()).toBe(hexOf('a\r\nb\r\nc\r\nd'));
  });

  it('no chip until the text has a line end', () => {
    const { area, container } = field('abc');
    expect(chipText(container)).toBeNull();
    edit(area(), 3, 3, '\n');
    expect(sourceHex()).toBe(hexOf('abc\n'));
    expect(chipText(container)).toBe('LF');
  });
});

// ---- the seeded model test ------------------------------------------------------------------

/** mulberry32: a small seeded generator, the same steps for a seed on every run */
function generator(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The plain model: characters, each line end one token holding its kind, and the chosen Enter */
interface ModelState {
  tokens: (string | LineEnd)[];
  chosen: LineEnd | undefined;
}
const isEnd = (t: string | LineEnd): t is LineEnd => t === 'lf' || t === 'crlf' || t === 'cr';
const modelEnds = (m: ModelState) => m.tokens.filter(isEnd);
const modelEnter = (m: ModelState) => m.chosen ?? defaultEnter(modelEnds(m));
const modelBytes = (m: ModelState) => m.tokens.map(t => (isEnd(t) ? BYTES[t] : t)).join('');
const modelArea = (m: ModelState) => m.tokens.map(t => (isEnd(t) ? '\n' : t)).join('');
const sameModel = (a: ModelState, b: ModelState) =>
  modelBytes(a) === modelBytes(b) && a.chosen === b.chosen;

/**
 * Bytes can't hold a lone CR straight before a lone LF (they read as one CRLF): of two such line
 * ends side by side, the new one (tokens from `from` to `to`) is CRLF, else the second
 */
function apart(tokens: (string | LineEnd)[], from: number, to: number) {
  for (let i = 0; i + 1 < tokens.length; i++) {
    if (tokens[i] === 'cr' && tokens[i + 1] === 'lf') {
      const firstNew = i >= from && i < to;
      const secondNew = i + 1 >= from && i + 1 < to;
      tokens[firstNew && !secondNew ? i : i + 1] = 'crlf';
    }
  }
  return tokens;
}

function startText(rand: () => number): string {
  const kinds: LineEnd[][] = [['lf'], ['crlf'], ['cr'], ['lf', 'crlf', 'cr'], []];
  const pool = kinds[Math.floor(rand() * kinds.length)];
  let s = '';
  const n = Math.floor(rand() * 12);
  for (let i = 0; i < n; i++) {
    s +=
      rand() < 0.35 && pool.length
        ? BYTES[pool[Math.floor(rand() * pool.length)]]
        : 'abé '[Math.floor(rand() * 4)];
  }
  return s;
}

describe('the Input field against a model of its bytes', () => {
  for (let seed = 1; seed <= 40; seed++) {
    it(`seed ${seed}`, () => {
      const rand = generator(seed);
      const start = startText(rand);
      const { area, container, unmount } = field(start);
      let m: ModelState = { tokens: [], chosen: undefined };
      {
        // The start text as tokens (a CR LF one token)
        const toks: (string | LineEnd)[] = [];
        for (const piece of start.match(/\r\n|\r|\n|[^\r\n]/gu) ?? []) {
          toks.push(
            piece === '\r\n' ? 'crlf' : piece === '\r' ? 'cr' : piece === '\n' ? 'lf' : piece
          );
        }
        m.tokens = toks;
      }
      const past: ModelState[] = [];
      let future: ModelState[] = [];
      const step = (next: ModelState) => {
        if (!sameModel(next, m)) {
          past.push(m);
          future = [];
        }
        m = next;
      };
      const log: string[] = [];
      for (let k = 0; k < 40; k++) {
        const r = rand();
        const len = m.tokens.length;
        if (r < 0.45) {
          // Typing: characters with or without Enter, or a paste with line ends (as LF)
          const at = Math.floor(rand() * (len + 1));
          const to = rand() < 0.3 ? Math.min(len, at + Math.floor(rand() * 3)) : at;
          let text = '';
          const n = 1 + Math.floor(rand() * 4);
          for (let i = 0; i < n; i++) text += rand() < 0.35 ? '\n' : 'xyΩ'[Math.floor(rand() * 3)];
          // A line end selected and typed over by Enter leaves the area's text as it was: the
          // browser sends no change, so nothing changes
          const was = modelArea(m);
          if (was.slice(0, at) + text + was.slice(to) === was) continue;
          log.push(`type ${JSON.stringify(text)} at ${at}..${to}`);
          const enter = modelEnter(m);
          const tokens = apart(
            [
              ...m.tokens.slice(0, at),
              ...text.split('').map(c => (c === '\n' ? enter : c)),
              ...m.tokens.slice(to),
            ],
            at,
            at + text.length
          );
          edit(area(), at, to, text);
          act(() => flushHistory());
          step({ tokens, chosen: m.chosen });
        } else if (r < 0.6 && len > 0) {
          // A delete (Backspace over a stretch)
          const at = Math.floor(rand() * len);
          const to = Math.min(len, at + 1 + Math.floor(rand() * 3));
          const collapsed = rand() < 0.5;
          log.push(`delete ${at}..${to}${collapsed ? ' (Backspace)' : ''}`);
          edit(area(), at, to, '', collapsed);
          act(() => flushHistory());
          const tokens = apart([...m.tokens.slice(0, at), ...m.tokens.slice(to)], 0, 0);
          step({ tokens, chosen: m.chosen });
        } else if (r < 0.72 && chipText(container) !== null) {
          const end = (['lf', 'crlf', 'cr'] as const)[Math.floor(rand() * 3)];
          log.push(`enter ${end}`);
          pick(container, `enter:${end}`);
          const chosen = end === defaultEnter(modelEnds(m)) ? undefined : end;
          step({ tokens: m.tokens, chosen });
        } else if (r < 0.82 && chipText(container) !== null) {
          const end = (['lf', 'crlf', 'cr'] as const)[Math.floor(rand() * 3)];
          const ends = modelEnds(m);
          if (ends.length && ends.every(e => e === end)) continue;
          log.push(`convert ${end}`);
          pick(container, `convert:${end}`);
          step({ tokens: m.tokens.map(t => (isEnd(t) ? end : t)), chosen: undefined });
        } else if (r < 0.93 && past.length) {
          log.push('undo');
          act(() => {
            (document.activeElement as HTMLElement | null)?.blur();
            applyHistory('undo');
          });
          future.push(m);
          m = past.pop() ?? m;
        } else if (future.length) {
          log.push('redo');
          act(() => {
            (document.activeElement as HTMLElement | null)?.blur();
            applyHistory('redo');
          });
          past.push(m);
          m = future.pop() ?? m;
        } else continue;
        const where = `seed ${seed}, start ${JSON.stringify(start)}, steps:\n${log.join('\n')}`;
        const got = { bytes: sourceHex(), area: area().value, enter: lookOf(sourceRef()).enter };
        const want = { bytes: hexOf(modelBytes(m)), area: modelArea(m), enter: m.chosen };
        if (JSON.stringify(got) !== JSON.stringify(want)) {
          throw new Error(`${where}
got  ${JSON.stringify(got)}
want ${JSON.stringify(want)}`);
        }
      }
      unmount();
    });
  }
});

describe('editLineEnds', () => {
  it('keeps the kinds outside the changed stretch, and gives the new ones Enter’s', () => {
    expect(editLineEnds('a\nb\nc', ['crlf', 'cr'], 'a\nb\nXc', 'lf', 5)).toEqual(['crlf', 'cr']);
    expect(editLineEnds('a\nb\nc', ['crlf', 'cr'], 'a\nc', 'lf', 2)).toEqual(['crlf']);
    expect(editLineEnds('a\nb', ['cr'], 'a\n\nb', 'lf', 2)).toEqual(['lf', 'cr']);
    // A lone CR straight before a new lone LF: the new one is CRLF, or the bytes read one line end
    expect(editLineEnds('a\nb', ['cr'], 'a\n\nb', 'lf', 3)).toEqual(['cr', 'crlf']);
    // No caret: the longest common start and end
    expect(editLineEnds('a\nb', ['cr'], 'a\nb\n', 'crlf')).toEqual(['cr', 'crlf']);
  });
});
