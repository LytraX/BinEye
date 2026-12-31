/**
 * A source's Save the data as a file…: a save that fails (a full disk in the copy, a browser's
 * refusal) is said in the save notice, as a monitor's is, and the source stays as it was: ready,
 * its value kept. A picker that wants a new click is offered there too.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { i18n } from '@i18n';
import { DialogSystem } from '@shared/ui/dialog-system';
import { SaveNotice } from '@/bitsmixer/features/sheets/bitsmixer-sheet/save-notice';
import { useSaveNotice } from '@/bitsmixer/features/save/save-notice-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { SaveFailed, SaveNeedsClick, type SaveWatch } from '@/bitsmixer/features/document/links';
import { PROGRESS_AFTER_MS } from '@/bitsmixer/features/save/save-monitor';
import { act as runAction } from './source-actions';
import { SourceStatus } from './source-status';

void i18n;

const mockSaveDataAs = jest.fn();
const mockLinkInstead = jest.fn();
const mockEmbed = jest.fn();
jest.mock('@/bitsmixer/features/document/links', () => {
  class SaveFailed extends Error {
    constructor(
      readonly reason: unknown,
      readonly partial: 'removed' | 'kept' | 'untouched' | null
    ) {
      super('failed');
    }
  }
  class SaveNeedsClick extends Error {
    constructor(
      readonly fileName: string,
      readonly resume: () => Promise<string | null>
    ) {
      super('click');
    }
  }
  return {
    SaveFailed,
    SaveNeedsClick,
    parentDir: (p: string) => p,
    saveDataAs: (id: string, watch: unknown) => mockSaveDataAs(id, watch),
    linkInstead: (id: string, watch: unknown) => mockLinkInstead(id, watch),
    embed: (id: string, confirm: (size: number) => Promise<boolean>) => mockEmbed(id, confirm),
    saveBytesAs: () => Promise.resolve(null),
  };
});

test('the large embed confirmation focuses Keep the link by default', async () => {
  const size = 300 * 1024 * 1024;
  const decided = jest.fn();
  mockEmbed.mockImplementation((_id, confirm) => confirm(size).then(decided));
  useSourceStore.getState().put('src-1', {
    ref: {
      id: 'src-1',
      kind: 'file',
      kindVersion: 1,
      mode: 'linked',
      name: 'capture.bin',
      follow: 'snapshot',
      fingerprint: { size, quick: null, mtime: null, content: null },
    },
    state: 'ready',
    size,
    value: { file: 'f1' },
  });
  render(
    <>
      <SourceStatus sourceId="src-1" variant="mode">
        linked
      </SourceStatus>
      <DialogSystem />
    </>
  );
  fireEvent.click(screen.getByText('linked'));
  fireEvent.click(screen.getByRole('button', { name: /Embed in the sheet/ }));
  expect(
    screen.getByText(
      'This adds 300 MiB to the document. Every save and copy of it carries the file.'
    )
  ).toBeTruthy();
  const keep = screen.getByRole('button', { name: 'Keep the link' });
  expect(document.activeElement).toBe(keep);
  fireEvent.click(keep);
  await waitFor(() => expect(decided).toHaveBeenCalledWith(false));
});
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

const READY = {
  ref: { kind: 'file', kindVersion: 1, mode: 'embedded', name: 'capture.bin' } as never,
  state: 'ready' as const,
  value: { entry: { doc: 'd1', name: 'e1' } } as never,
  size: 3_000_000,
};

beforeEach(() => {
  useSourceStore.getState().reset();
  useSourceStore.getState().put('src-1', READY);
  useSaveNotice.setState({ failed: null, runs: [], offer: null });
  mockSaveDataAs.mockReset();
});

/** The source's popover opened by a click, and its Save the data as a file… clicked */
function clickSave() {
  render(
    <>
      <SourceStatus sourceId="src-1" variant="mode">
        in the sheet
      </SourceStatus>
      <SaveNotice />
    </>
  );
  const trigger = screen.getByText('in the sheet').closest('[role="button"]');
  if (!trigger) throw new Error('no trigger');
  fireEvent.click(trigger);
  const save = document.querySelector<HTMLElement>('[data-bm-source-action="saveDataAs"]');
  if (!save) throw new Error('no save action');
  act(() => save.click());
}

/** The popover opened again on the source already shown, and its save clicked */
function clickSaveAgain() {
  const trigger = screen.getByText('in the sheet').closest('[role="button"]');
  if (!trigger) throw new Error('no trigger');
  fireEvent.click(trigger);
  const save = document.querySelector<HTMLElement>('[data-bm-source-action="saveDataAs"]');
  if (!save) throw new Error('no save action');
  act(() => save.click());
}

/** A save of 100 bytes that has written 40 of them and goes on until it's stopped */
const endless = (_id: string, { filling, signal }: SaveWatch) => {
  filling?.(0, 100);
  filling?.(40, 100);
  return new Promise((_resolve, reject) =>
    signal?.addEventListener('abort', () => reject(new SaveFailed(signal.reason, 'removed')))
  );
};

describe('a source’s save that takes long', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it.each(['saveDataAs', 'linkInstead'] as const)('%s: says how far it is, and stops', async a => {
    mockSaveDataAs.mockImplementation(endless);
    mockLinkInstead.mockImplementation(endless);
    render(<SaveNotice />);
    act(() => runAction('src-1', a, () => Promise.resolve(false)));
    expect(screen.queryByRole('status')).toBeNull();
    act(() => void jest.advanceTimersByTime(PROGRESS_AFTER_MS));
    expect(screen.getByRole('status').textContent).toContain('40');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await Promise.resolve();
    });
    expect(screen.getByRole('status').textContent).toBe(
      'The data wasn’t saved: the save was cancelled. The partial file was removed.'
    );
    expect(useSourceStore.getState().sources['src-1']).toMatchObject(READY);
  });
});

describe('a source’s failed save', () => {
  it('leaves the source ready and says why in the save notice', async () => {
    // The browser's refusal is logged as well as said
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockSaveDataAs.mockRejectedValue(
      new SaveFailed(new DOMException('disk full', 'QuotaExceededError'), 'removed')
    );
    clickSave();
    const notice = await screen.findByRole('status');
    expect(notice.getAttribute('data-bm-save-notice')).toBe('failed');
    expect(notice.textContent).toBe(
      'The data wasn’t saved: The browser has no room left for this sheet. The partial file was removed.'
    );
    const s = useSourceStore.getState().sources['src-1'];
    expect(s).toMatchObject({ state: 'ready', value: READY.value });
    expect(s?.detail).toBeUndefined();
    warn.mockRestore();
  });

  it('offers the save when the picker wants a new click', async () => {
    const resume = jest.fn(() => Promise.resolve(null));
    mockSaveDataAs.mockRejectedValue(new SaveNeedsClick('capture.bin', resume));
    clickSave();
    const notice = await screen.findByRole('status');
    expect(notice.textContent).toBe('Ready to save capture.binSave…');
    fireEvent.click(screen.getByRole('button', { name: 'Save…' }));
    await waitFor(() => expect(resume).toHaveBeenCalled());
    expect(useSourceStore.getState().sources['src-1']?.state).toBe('ready');
  });

  it('drops its offer when the source changes, and closes it by its control', async () => {
    mockSaveDataAs.mockRejectedValue(new SaveNeedsClick('capture.bin', jest.fn()));
    clickSave();
    await screen.findByRole('status');
    // A new value for the source (an edit, another file): the offer was the old one's
    act(() =>
      useSourceStore
        .getState()
        .put('src-1', { ...READY, value: { entry: { doc: 'd1', name: 'e2' } } as never })
    );
    expect(screen.queryByRole('status')).toBeNull();
    clickSaveAgain();
    await screen.findByRole('status');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('puts an earlier save’s failure away when it starts', () => {
    useSaveNotice
      .getState()
      .show('The data wasn’t saved: the value changed while it was being saved.');
    mockSaveDataAs.mockReturnValue(new Promise(() => undefined));
    clickSave();
    expect(document.querySelector('[data-bm-save-notice]')).toBeNull();
    expect(useSaveNotice.getState().failed).toBeNull();
  });
});
