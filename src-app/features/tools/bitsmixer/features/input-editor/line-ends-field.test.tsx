/**
 * The Input's Text mode and line ends (UI.md, "Line ends in Text mode"): an edit keeps the line
 * ends the user didn't type; Enter and a paste type the chosen kind; Convert rewrites them all as
 * one undo step; the field's own undo and redo, and a copied text pasted back, give the line ends
 * back as they were. A seeded model test drives the real field (typing, Enter, deletes, copies,
 * cuts and pastes, the field's own undo and redo, the chip's menu, the sheet's undo and redo) on
 * LF, CRLF, CR and mixed texts, and checks the source's bytes against a plain model after every
 * step.
 */
import { act, fireEvent, render } from '@testing-library/react';
import { i18n } from '@i18n';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSourceStore, type SourceRuntime } from '@/bitsmixer/stores/source-store';
import { applyHistory, flushHistory, resetHistory } from '@/bitsmixer/stores/history';
import { inlineBytes } from '@shared/tools/bitsmixer/projection/inline-data';
import { InputField } from './input-field';
import { lookOf } from '@shared/tools/bitsmixer/input-look';
import { encodingOrDefault, loadEncoding } from '@shared/tools/bitsmixer/encodings/encodings';
import { defaultEnter, editLineEnds, type LineEnd } from '@shared/tools/bitsmixer/line-ends';

void i18n;

jest.mock('@/bitsmixer/features/document/links', () => ({ parentDir: (p: string) => p }));
jest.mock('@/bitsmixer/features/document/web-storage', () => ({
  getLinkHandle: () => Promise.resolve(null),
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

/**
 * An Input in Text mode over this text (inline, as hex), on the sheet; `bytes`: the bytes as hex
 * in place of the text's UTF-8, in `encoding`
 */
function field(full: string, bytes?: { hex: string; encoding: string }) {
  const hex = bytes?.hex ?? hexOf(full);
  useSourceStore.getState().put('src-1', {
    ref: {
      id: 'src-1',
      kind: 'data',
      kindVersion: bytes ? 2 : 1,
      mode: 'inline',
      form: 'hex',
      view: 'text',
      value: hex,
      ...(bytes ? { encoding: bytes.encoding } : {}),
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
  collapsed = false,
  inputType = text ? 'insertText' : 'deleteContentBackward'
) {
  const before = area.value;
  const after = before.slice(0, from) + text + before.slice(to);
  act(() => {
    area.focus();
    area.setSelectionRange(collapsed ? to : from, to);
    area.dispatchEvent(
      new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType })
    );
    setValue(area, after);
    area.setSelectionRange(from + text.length, from + text.length);
    fireEvent.change(area);
  });
}

/**
 * The field's own undo or redo (Ctrl+Z, Ctrl+Y in the area): the browser puts back a text the
 * area held, as one input of that type
 */
function areaHistory(
  area: HTMLTextAreaElement,
  text: string,
  inputType: 'historyUndo' | 'historyRedo'
) {
  act(() => {
    area.focus();
    area.dispatchEvent(
      new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType })
    );
    setValue(area, text);
    area.setSelectionRange(text.length, text.length);
    fireEvent.change(area);
  });
}

/**
 * Ctrl+Z or Ctrl+Y pressed in the area, as a browser handles it: the key first; when the page
 * doesn't take it, the browser's history input; when the page doesn't take that either, the
 * browser's own undo or redo, which puts back `browserText` (its own step, which may join several
 * edits). True when the page took it
 */
function fieldKey(area: HTMLTextAreaElement, dir: 'undo' | 'redo', browserText: () => string) {
  let taken = false;
  act(() => {
    area.focus();
    const key = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: dir === 'undo' ? 'z' : 'y',
      ctrlKey: true,
    });
    area.dispatchEvent(key);
    if (key.defaultPrevented) {
      taken = true;
      return;
    }
    const history = new InputEvent('beforeinput', {
      bubbles: true,
      cancelable: true,
      inputType: dir === 'undo' ? 'historyUndo' : 'historyRedo',
    });
    area.dispatchEvent(history);
    if (history.defaultPrevented) {
      taken = true;
      return;
    }
    const text = browserText();
    setValue(area, text);
    area.setSelectionRange(text.length, text.length);
    fireEvent.change(area);
  });
  return taken;
}

/** A copy or a cut of the area's selection: the event the browser fires first, then the cut */
function clip(area: HTMLTextAreaElement, from: number, to: number, kind: 'copy' | 'cut') {
  act(() => {
    area.focus();
    area.setSelectionRange(from, to);
    area.dispatchEvent(new Event(kind, { bubbles: true, cancelable: true }));
  });
  if (kind === 'cut') edit(area, from, to, '', false, 'deleteByCut');
}

/** The line-ends menu's Convert items, opened by a click: each greyed or not, and its words */
function convertItems(container: HTMLElement) {
  const chip = container.querySelector('[data-bm-check-chip="line-ends"]') as HTMLElement;
  act(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.mouseDown(chip);
    fireEvent.click(chip);
  });
  const items = [...document.querySelectorAll<HTMLElement>('[data-bm-check-choice^="convert:"]')];
  return items.map(i => ({
    off: i.getAttribute('aria-disabled') === 'true',
    detail: i.lastElementChild?.textContent ?? '',
  }));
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

  it('the field’s own undo gives a deleted line end back as it was', () => {
    // 61 0D 0A 62: the line end selected, Backspace, Ctrl+Z
    const { area } = field('a\r\nb');
    edit(area(), 1, 2, '');
    expect(sourceHex()).toBe('6162');
    areaHistory(area(), 'a\nb', 'historyUndo');
    expect(sourceHex()).toBe('610d0a62');
    // Ctrl+Y: deleted again; Ctrl+Z: back again
    areaHistory(area(), 'ab', 'historyRedo');
    expect(sourceHex()).toBe('6162');
    areaHistory(area(), 'a\nb', 'historyUndo');
    expect(sourceHex()).toBe('610d0a62');
  });

  it('an input method’s composition is one change and one undo step', () => {
    // Three updates of half-typed text, then the composition's end: nothing reaches the source
    // before the end, and one Ctrl+Z gives the bytes before it back
    const { area } = field('ab\r\ncd');
    const updates = ['k', 'ka', 'か'];
    act(() => {
      area().focus();
      area().setSelectionRange(5, 5);
      area().dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    });
    for (const u of updates) {
      act(() => {
        const opts = { bubbles: true, cancelable: true, isComposing: true };
        area().dispatchEvent(
          new InputEvent('beforeinput', { ...opts, inputType: 'insertCompositionText', data: u })
        );
        setValue(area(), 'ab\ncd' + u);
        area().setSelectionRange(5 + u.length, 5 + u.length);
        area().dispatchEvent(
          new InputEvent('input', { ...opts, inputType: 'insertCompositionText', data: u })
        );
      });
      expect(sourceHex()).toBe(hexOf('ab\r\ncd'));
    }
    act(() => {
      area().dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'か' }));
    });
    expect(sourceHex()).toBe(hexOf('ab\r\ncdか'));
    expect(fieldKey(area(), 'undo', () => 'ab\ncdka')).toBe(true);
    act(() => flushHistory());
    expect(area().value).toBe('ab\ncd');
    expect(sourceHex()).toBe(hexOf('ab\r\ncd'));
    // Nothing more to undo in the field: the half-typed updates were never steps
    fieldKey(area(), 'undo', () => 'ab\ncd');
    expect(area().value).toBe('ab\ncd');
  });

  it('a run that deletes a CRLF and types Enter (LF) back undoes to the bytes before it', () => {
    // One run of keys at the caret, which the browser would undo as one step, its text the same
    // as a state inside the run: Backspace over the line end, Enter (set to LF), x. Ctrl+Z three
    // times, one for each key (a browser has nothing left after its one step)
    const { area, container } = field('a\r\nb');
    pick(container, 'enter:lf');
    edit(area(), 1, 2, '', true);
    edit(area(), 1, 1, '\n');
    edit(area(), 2, 2, 'x');
    expect(sourceHex()).toBe(hexOf('a\nxb'));
    for (let k = 0; k < 3; k++) fieldKey(area(), 'undo', () => 'a\nb');
    act(() => flushHistory());
    expect(area().value).toBe('a\nb');
    expect(sourceHex()).toBe(hexOf('a\r\nb'));
  });

  it('with Enter set to LF, lines deleted and undone in the field come back CRLF', () => {
    const { area, container } = field('one\r\ntwo\r\nthree\r\nfour');
    pick(container, 'enter:lf');
    // "two\nthree\n" deleted, then Ctrl+Z
    edit(area(), 4, 14, '');
    expect(sourceHex()).toBe(hexOf('one\r\nfour'));
    areaHistory(area(), 'one\ntwo\nthree\nfour', 'historyUndo');
    expect(sourceHex()).toBe(hexOf('one\r\ntwo\r\nthree\r\nfour'));
    // Enter still types LF
    edit(area(), 3, 3, '\n');
    expect(sourceHex()).toBe(hexOf('one\n\r\ntwo\r\nthree\r\nfour'));
  });

  it('Ctrl+A, Ctrl+X, Ctrl+V gives the same bytes back; another paste types Enter’s', () => {
    const { area } = field('a\r\nb\rc\n');
    clip(area(), 0, 6, 'cut');
    expect(sourceHex()).toBe('');
    edit(area(), 0, 0, 'a\nb\nc\n', false, 'insertFromPaste');
    expect(sourceHex()).toBe(hexOf('a\r\nb\rc\n'));
    edit(area(), 6, 6, 'd\n', false, 'insertFromPaste');
    expect(sourceHex()).toBe(hexOf('a\r\nb\rc\nd\r\n'));
  });

  it('no Convert on a text without line ends, Enter set', () => {
    const { area, container } = field('a\nb');
    pick(container, 'enter:crlf');
    edit(area(), 1, 2, '');
    expect(sourceHex()).toBe('6162');
    // The chip stays (Enter was chosen); its Convert items are greyed
    expect(chipText(container)).toBe('CRLF');
    expect(convertItems(container).every(i => i.off)).toBe(true);
  });

  it('no Convert where a text has a second byte form (ISO-2022-JP’s ESC ( J)', async () => {
    await loadEncoding('iso-2022-jp');
    // ESC ( J, A CR LF B, ESC ( B: JIS X 0201 Roman reads as ASCII and encodes back without the
    // escape, so rewriting the line ends would change other bytes
    const hex = '1b284a' + '410d0a42' + '1b2842';
    const { container } = field('', { hex, encoding: 'iso-2022-jp' });
    expect(chipText(container)).toBe('CRLF');
    const items = convertItems(container);
    expect(items.map(i => i.off)).toEqual([true, true, true]);
    expect(items[0].detail).toBe('Not valid Japanese (ISO-2022-JP)');
    expect(sourceHex()).toBe(hex);
  });

  it('no chip until the text has a line end', () => {
    const { area, container } = field('abc');
    expect(chipText(container)).toBeNull();
    edit(area(), 3, 3, '\n');
    expect(sourceHex()).toBe(hexOf('abc\n'));
    expect(chipText(container)).toBe('LF');
  });

  it('works out Convert only as the menu opens, not at every keystroke', () => {
    const utf8 = encodingOrDefault('utf-8');
    const { area, container } = field('a\r\nb');
    // Where each encode came from: a render of the field, or an event (the write, the menu)
    const real = utf8.encode.bind(utf8);
    const calls: boolean[] = [];
    const encode = jest.spyOn(utf8, 'encode').mockImplementation((...a) => {
      calls.push((new Error().stack ?? '').includes('renderWithHooks'));
      return real(...a);
    });
    for (let k = 0; k < 5; k++) edit(area(), 4 + k, 4 + k, 'c');
    expect(sourceHex()).toBe(hexOf('a\r\nbccccc'));
    // Typing encodes only in its events (the bytes it writes), never as the field draws
    const typed = calls.length;
    expect(typed).toBeGreaterThan(0);
    expect(calls.filter(Boolean)).toEqual([]);
    // The menu opened: one encode more, and Convert is there
    expect(convertItems(container).map(i => i.off)).toEqual([false, true, false]);
    expect(calls.length).toBe(typed + 1);
    expect(calls.filter(Boolean)).toEqual([]);
    encode.mockRestore();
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
      // The field's own undo and redo: the states its edits left, one edit each, and the browser's
      // own step each edit is in. The browser joins a run of typing and deletes at the caret into
      // one step, and cuts the run where it chooses (here: at random). A change from elsewhere
      // (Convert, the sheet's undo) puts the area's text in place anew, which ends them
      let areaPast: { state: ModelState; group: number }[] = [];
      let areaFuture: { state: ModelState; group: number }[] = [];
      let group = 0;
      // Where the last edit left the caret, while the next edit may join its step
      let runCaret = null as number | null;
      const fieldEdit = (joins: boolean, caretAfter: number) => {
        if (!joins || rand() < 0.2) group++;
        areaPast.push({ state: m, group });
        areaFuture = [];
        runCaret = caretAfter;
      };
      const fromElsewhere = () => {
        areaPast = [];
        areaFuture = [];
        runCaret = null;
        group++;
      };
      /**
       * Ctrl+Z or Ctrl+Y in the field: the page's own undo is one edit; the browser's (when the
       * page leaves the key to it) is its whole step. The state it lands on
       */
      const fieldHistory = (dir: 'undo' | 'redo'): ModelState => {
        const [from, to] = dir === 'undo' ? [areaPast, areaFuture] : [areaFuture, areaPast];
        let browser = from.length - 1;
        while (browser > 0 && from[browser - 1].group === from[from.length - 1].group) browser--;
        const taken = fieldKey(area(), dir, () => modelArea(from[browser].state));
        log.push(`field ${dir}${taken ? '' : ' (the browser’s)'}`);
        const stop = taken ? from.length - 1 : browser;
        let at = m;
        while (from.length > stop) {
          const e = from.pop() as { state: ModelState; group: number };
          to.push({ state: at, group: e.group });
          at = e.state;
        }
        runCaret = null;
        return at;
      };
      // The text last copied or cut in the field, as tokens
      let copied: (string | LineEnd)[] | null = null;
      const range = (len: number) => {
        const at = Math.floor(rand() * len);
        return [at, Math.min(len, at + 1 + Math.floor(rand() * 4))] as const;
      };
      const log: string[] = [];
      for (let k = 0; k < 40; k++) {
        const r = rand();
        const len = m.tokens.length;
        if (r < 0.47 && r >= 0.33 && len > 0) {
          // A copy, or a cut, of a stretch
          const [at, to] = range(len);
          copied = m.tokens.slice(at, to);
          if (rand() < 0.5) {
            log.push(`copy ${at}..${to}`);
            clip(area(), at, to, 'copy');
            runCaret = null;
            continue;
          }
          log.push(`cut ${at}..${to}`);
          fieldEdit(false, at);
          clip(area(), at, to, 'cut');
          act(() => flushHistory());
          const tokens = apart([...m.tokens.slice(0, at), ...m.tokens.slice(to)], 0, 0);
          step({ tokens, chosen: m.chosen });
        } else if (r < 0.55 && r >= 0.47 && copied) {
          // The copied text pasted back: its line ends keep their kinds
          const at = Math.floor(rand() * (len + 1));
          const to = rand() < 0.3 ? Math.min(len, at + Math.floor(rand() * 3)) : at;
          const text = copied.map(t => (isEnd(t) ? '\n' : t)).join('');
          const was = modelArea(m);
          if (was.slice(0, at) + text + was.slice(to) === was) continue;
          log.push(`paste ${JSON.stringify(text)} at ${at}..${to}`);
          const tokens = apart(
            [...m.tokens.slice(0, at), ...copied, ...m.tokens.slice(to)],
            at,
            at + copied.length
          );
          fieldEdit(false, at + text.length);
          edit(area(), at, to, text, false, 'insertFromPaste');
          act(() => flushHistory());
          step({ tokens, chosen: m.chosen });
        } else if (r < 0.62 && r >= 0.55 && areaPast.length) {
          // Ctrl+Z in the field: the text before its last edit, with its line ends
          const back = fieldHistory('undo');
          act(() => flushHistory());
          step({ tokens: back.tokens, chosen: m.chosen });
        } else if (r < 0.66 && r >= 0.62 && areaFuture.length) {
          // Ctrl+Y in the field
          const on = fieldHistory('redo');
          act(() => flushHistory());
          step({ tokens: on.tokens, chosen: m.chosen });
        } else if (r < 0.33) {
          // Typing: characters with or without Enter, or a paste with line ends (as LF); half the
          // time on at the caret, as a run of typing goes
          const on = runCaret !== null && runCaret <= len && rand() < 0.5;
          const at = on ? (runCaret ?? 0) : Math.floor(rand() * (len + 1));
          const to = !on && rand() < 0.3 ? Math.min(len, at + Math.floor(rand() * 3)) : at;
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
          fieldEdit(on || (to === at && at === runCaret), at + text.length);
          edit(area(), at, to, text);
          act(() => flushHistory());
          step({ tokens, chosen: m.chosen });
        } else if (r < 0.75 && len > 0) {
          // A delete (Backspace over a stretch); half the time Backspace at the caret, as a run of
          // typing and deletes goes
          const on = runCaret !== null && runCaret > 0 && runCaret <= len && rand() < 0.5;
          const to = on ? (runCaret ?? 0) : 0;
          const at = on ? Math.max(0, to - 1 - Math.floor(rand() * 2)) : Math.floor(rand() * len);
          const end = on ? to : Math.min(len, at + 1 + Math.floor(rand() * 3));
          const collapsed = on || rand() < 0.5;
          log.push(`delete ${at}..${end}${collapsed ? ' (Backspace)' : ''}`);
          fieldEdit(collapsed && end === runCaret, at);
          edit(area(), at, end, '', collapsed);
          act(() => flushHistory());
          const tokens = apart([...m.tokens.slice(0, at), ...m.tokens.slice(end)], 0, 0);
          step({ tokens, chosen: m.chosen });
        } else if (r < 0.82 && chipText(container) !== null) {
          const end = (['lf', 'crlf', 'cr'] as const)[Math.floor(rand() * 3)];
          log.push(`enter ${end}`);
          pick(container, `enter:${end}`);
          runCaret = null;
          const chosen = end === defaultEnter(modelEnds(m)) ? undefined : end;
          step({ tokens: m.tokens, chosen });
        } else if (r < 0.88 && chipText(container) !== null) {
          const end = (['lf', 'crlf', 'cr'] as const)[Math.floor(rand() * 3)];
          const ends = modelEnds(m);
          // Greyed: no line end, or all of that kind already
          if (!ends.length || ends.every(e => e === end)) continue;
          log.push(`convert ${end}`);
          fromElsewhere();
          pick(container, `convert:${end}`);
          step({ tokens: m.tokens.map(t => (isEnd(t) ? end : t)), chosen: undefined });
        } else if (r < 0.95 && past.length) {
          log.push('undo');
          fromElsewhere();
          act(() => {
            (document.activeElement as HTMLElement | null)?.blur();
            applyHistory('undo');
          });
          future.push(m);
          m = past.pop() ?? m;
        } else if (future.length) {
          log.push('redo');
          fromElsewhere();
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
