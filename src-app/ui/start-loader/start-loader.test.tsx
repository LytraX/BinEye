/**
 * The start's loader (task 148; UI.md, "The start's loader"): its stages, its progress, and when it
 * shows and goes, on Jest's fake clock (`performance.now()` included). The HTML's loader began at
 * the page's time 0 here (jsdom has no navigation entry).
 */
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { markLoad, resetLoadMarks, type LoadStage } from '@utils/load-marks';
import { startLoaderHtml, START_LOADING_TEXT } from '@shared/ui/start-loader-html';
import { i18n } from '@i18n';
import { StartLoaderHost } from './start-loader-host';
import {
  loaderHideAt,
  MIN_SHOWN_MS,
  reportStartFailure,
  SHOW_AFTER_MS,
  startProgress,
  startStage,
  useStartStore,
} from './start-status';
import { reportWasmBytes, resetStartBytes, startSizes, trackStartBytes } from './start-bytes';

void i18n;

const set = (...stages: LoadStage[]) => new Set<LoadStage>(stages);

beforeEach(() => {
  jest.useFakeTimers();
  resetLoadMarks();
  resetStartBytes();
  useStartStore.setState({
    marks: new Set(),
    tool: null,
    documentName: null,
    bytes: null,
    failure: null,
  });
});
afterEach(() => jest.useRealTimers());

describe('the stages', () => {
  it('Words and the index: "Loading BinEye" until their first frame', () => {
    expect(startStage(set('main', 'react-commit'), 'words')).toBe('app');
    expect(startStage(set('main', 'react-commit'), 'index')).toBe('app');
    expect(startStage(set('main', 'tool-painted'), 'words')).toBeNull();
  });

  it('a route that isn’t a tool (Settings, Help): over at React’s first commit', () => {
    expect(startStage(set('main'), null)).toBe('app');
    expect(startStage(set('main', 'react-commit'), null)).toBeNull();
  });

  it('BitsMixer: its chunk, then the engine, then the document', () => {
    expect(startStage(set('main', 'react-commit'), 'bitsmixer')).toBe('app');
    expect(startStage(set('bm-chunk', 'engine-start'), 'bitsmixer')).toBe('engine');
    // The restore begins before the engine's hello: still the engine's stage
    expect(startStage(set('bm-chunk', 'doc-restore'), 'bitsmixer')).toBe('engine');
    expect(startStage(set('bm-chunk', 'engine-ready'), 'bitsmixer')).toBe('document');
    expect(startStage(set('bm-chunk', 'engine-ready', 'tool-painted'), 'bitsmixer')).toBeNull();
  });
});

describe('the progress', () => {
  it('none where nothing is measurable: Words, the index, the dev server’s page', () => {
    expect(startProgress(set('main'), 'words', 'web', { done: 1, total: 2 })).toBeNull();
    expect(startProgress(set('main'), 'index', 'desktop', null)).toBeNull();
    expect(startProgress(set('main'), 'bitsmixer', 'web', null)).toBeNull();
  });

  it('the web: the bytes, then the steps; never full before the end', () => {
    const p = (marks: Set<LoadStage>, done: number) =>
      startProgress(marks, 'bitsmixer', 'web', { done, total: 1000 }) as number;
    expect(p(set('main'), 0)).toBe(0);
    expect(p(set('main'), 500)).toBeGreaterThan(0);
    expect(p(set('main'), 1000)).toBeGreaterThan(p(set('main'), 500));
    expect(p(set('main', 'engine-ready'), 1000)).toBeGreaterThan(p(set('main'), 1000));
    expect(p(set('main', 'engine-ready', 'doc-restored'), 1000)).toBeLessThan(1);
    // More bytes than the build said (another compression) never pass the download's share
    expect(p(set('main'), 5000)).toBe(p(set('main'), 1000));
  });

  it('the desktop: its steps', () => {
    const p = (marks: Set<LoadStage>) =>
      startProgress(marks, 'bitsmixer', 'desktop', null) as number;
    expect(p(set('main'))).toBe(0);
    expect(p(set('bm-chunk'))).toBeGreaterThan(0);
    expect(p(set('bm-chunk', 'engine-ready'))).toBeGreaterThan(p(set('bm-chunk')));
    expect(p(set('bm-chunk', 'engine-ready', 'doc-restored'))).toBeLessThan(1);
  });

  it('counts BitsMixer’s files from the build’s sizes, the .wasm as it streams', () => {
    const sizes = { 'assets/bitsmixer-A.js': 100, 'assets/bm-engine-worker-B.wasm': 900 };
    expect(startSizes(btoa(JSON.stringify(sizes)))).toEqual(sizes);
    // The dev server's page: the token as it is, no sizes
    expect(startSizes('__BINEYE_START_SIZES__')).toBeNull();
    const observers: ((entries: { name: string }[]) => void)[] = [];
    (globalThis as { PerformanceObserver?: unknown }).PerformanceObserver = class {
      constructor(private cb: (l: { getEntries(): { name: string }[] }) => void) {}
      observe() {
        observers.push(e => this.cb({ getEntries: () => e }));
      }
    };
    trackStartBytes(sizes);
    expect(useStartStore.getState().bytes).toEqual({ done: 0, total: 1000 });
    observers[0]([{ name: 'http://x/assets/bitsmixer-A.js' }]);
    expect(useStartStore.getState().bytes).toEqual({ done: 100, total: 1000 });
    reportWasmBytes(450);
    expect(useStartStore.getState().bytes).toEqual({ done: 550, total: 1000 });
  });
});

describe('when it shows and goes', () => {
  it('a start that ends before 700 ms never shows it; a later one keeps it 300 ms', () => {
    expect(SHOW_AFTER_MS).toBe(700);
    expect(MIN_SHOWN_MS).toBe(300);
    expect(loaderHideAt(0, 650)).toBe(650);
    expect(loaderHideAt(0, 710)).toBe(1000);
    expect(loaderHideAt(0, 1400)).toBe(1400);
    // The HTML drew it late (a slow HTML): the times follow it
    expect(loaderHideAt(1000, 1600)).toBe(1600);
    expect(loaderHideAt(1000, 1750)).toBe(2000);
  });

  const host = (path: string) =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <StartLoaderHost />
      </MemoryRouter>
    );
  const loader = () => document.querySelector<HTMLElement>('.bineye-loader');

  it('a warm start (done at 600 ms): it was there with its delay, and goes without showing', () => {
    host('/tools/words');
    expect(loader()).not.toBeNull();
    // It waits for its 700 ms, as the HTML's did (opacity 0 until then)
    expect(parseFloat(loader()?.style.animationDelay ?? '')).toBeGreaterThan(650);
    act(() => {
      jest.advanceTimersByTime(600);
      markLoad('tool-painted');
    });
    expect(loader()).toBeNull();
  });

  it('a start done at 800 ms: shown at 700, it stays until 1000', () => {
    host('/tools/words');
    act(() => {
      jest.advanceTimersByTime(800);
      markLoad('tool-painted');
    });
    expect(loader()).not.toBeNull();
    act(() => jest.advanceTimersByTime(150));
    expect(loader()).not.toBeNull();
    act(() => jest.advanceTimersByTime(60));
    expect(loader()).toBeNull();
  });

  it('a loader the HTML showed already is taken over shown (a negative delay)', () => {
    act(() => jest.advanceTimersByTime(2000));
    host('/tools/words');
    expect(parseFloat(loader()?.style.animationDelay ?? '')).toBeLessThan(0);
    expect(screen.getByText(START_LOADING_TEXT)).toBeInTheDocument();
  });

  it('BitsMixer: one line that changes, then Opening <document>', () => {
    host('/tools/bitsmixer');
    expect(screen.getByText('Loading BinEye')).toBeInTheDocument();
    act(() => markLoad('bm-chunk'));
    expect(screen.getByText('Starting the engine')).toBeInTheDocument();
    act(() => {
      useStartStore.getState().setDocumentName('Cases.bitsmixer.bineye');
      markLoad('engine-ready');
    });
    expect(screen.getByText('Opening Cases')).toBeInTheDocument();
    expect(document.querySelectorAll('.bineye-loader__text')).toHaveLength(1);
  });

  it('a failure says what failed, with Retry, and stays', () => {
    host('/tools/bitsmixer');
    act(() => {
      markLoad('bm-chunk');
      reportStartFailure("the engine's .wasm: HTTP 404");
    });
    expect(screen.getByRole('alert')).toHaveTextContent('its WebAssembly file didn’t arrive');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    act(() => jest.advanceTimersByTime(60000));
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('offline with no .wasm kept, it says BitsMixer needs one start online, with Retry', () => {
    host('/tools/bitsmixer');
    act(() => {
      markLoad('bm-chunk');
      reportStartFailure("the engine's .wasm: offline, and no copy is kept", true);
    });
    expect(useStartStore.getState().failure).toEqual({ kind: 'offline' });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'BitsMixer needs to be opened once while online before it works offline'
    );
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('BitsMixer’s start ends when its engine has answered too (an empty sheet is drawn first)', () => {
    expect(startStage(set('bm-chunk', 'doc-restored', 'tool-painted'), 'bitsmixer')).toBe('engine');
    expect(startStage(set('bm-chunk', 'tool-painted', 'engine-ready'), 'bitsmixer')).toBeNull();
    // Words needs no engine
    expect(startStage(set('tool-painted'), 'words')).toBeNull();
  });

  it('a failure after the engine answered is the sheet’s own notice’s, not the loader’s', () => {
    markLoad('engine-ready');
    reportStartFailure('the worker did not start in time');
    expect(useStartStore.getState().failure).toBeNull();
  });
});

describe('the HTML’s first stage', () => {
  it('is the component’s markup, with the words of ui.start.loading', () => {
    expect(i18n.t('ui.start.loading')).toBe(START_LOADING_TEXT);
    const html = startLoaderHtml();
    expect(html).toContain('class="bineye-loader"');
    expect(html).toContain('data-indeterminate=""');
    expect(html).toContain(`>${START_LOADING_TEXT}</div>`);
    expect(startLoaderHtml('a <b>')).toContain('a &#60;b&#62;');
  });
});
