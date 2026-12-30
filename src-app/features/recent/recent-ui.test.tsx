/**
 * The recent documents where the user sees them: the start screen's section, the menu beside Open
 * in both tools, and Settings' switch, over a stand-in of the desktop's storage file
 */
import '@i18n';
import i18n from 'i18next';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { DialogSystem } from '@shared/ui/dialog-system';
import { createEmptyDocument, serializeDocument } from '@shared/format/words';
import { closeDocument, openDocument, useViewStateStore } from '@/words/stores';
import { MainToolbar } from '@/words/features/main-toolbar/main-toolbar';
import { DocBar } from '@/bitsmixer/features/document/doc-bar';
import { GeneralSection } from '@features/settings/general-section';
import { Welcome } from '@features/welcome';
import { desktop } from '@utils/store/host-storage';
import { showSnack } from '@shared/ui/snack';
import { clearRecent, keepRecent, recentList, recentNoted } from './recent-documents';
import { adding, RECENT_KEY } from './recent-list';
import { whenText } from './recent-row';

jest.mock('@shared/ui/snack', () => ({ showSnack: jest.fn() }));
jest.mock('@assets/wordsicon.svg?react', () => () => null, { virtual: true });
jest.mock('@assets/bitsmixericon.svg?react', () => () => null, { virtual: true });
let mockSandboxed = false;
jest.mock('@utils/system', () => ({
  ...jest.requireActual<object>('@utils/system'),
  isCppBackend: true,
  get isSandboxed() {
    return mockSandboxed;
  },
}));
jest.mock('@utils/store/host-storage', () => {
  const { createDesktopStorage } = jest.requireActual<
    typeof import('@utils/store/desktop-storage')
  >('@utils/store/desktop-storage');
  return {
    ...jest.requireActual<object>('@utils/store/host-storage'),
    desktop: createDesktopStorage({}, () => Promise.resolve({ success: true })),
  };
});

const HOUR = 3_600_000;
const gone = new Set<string>();
/** The system can't say whether these are there */
const unread = new Set<string>();
/** A folder whose computer sleeps: no answer comes */
let asleep = false;

const fill = (count: number, folder = 'C:\\Work\\headers') => {
  for (let i = count; i > 0; i--)
    desktop?.update(
      RECENT_KEY,
      adding(`id-${i}`, {
        path: `${folder}\\file ${i}.bineye`,
        tool: i % 2 ? 'words' : 'bitsmixer',
        at: Date.now() - i * HOUR * 30,
      })
    );
};

beforeEach(() => {
  gone.clear();
  unread.clear();
  asleep = false;
  Object.assign(window, {
    lookForFile: (path: string) =>
      asleep
        ? new Promise(() => undefined)
        : Promise.resolve(
            gone.has(path)
              ? { success: false, error: 'file-not-found' }
              : unread.has(path)
                ? { success: false, error: 'file-read-failed' }
                : { success: true, path }
          ),
    readFile: () =>
      Promise.resolve({ success: true, data: serializeDocument(createEmptyDocument()) }),
  });
  keepRecent(true);
  closeDocument();
});
afterEach(async () => {
  await recentNoted();
  clearRecent();
  closeDocument();
});

const Place = () => <output>{useLocation().pathname}</output>;
const show = (what: React.ReactNode) =>
  render(
    <MemoryRouter initialEntries={['/']}>
      {what}
      <Place />
      <DialogSystem />
    </MemoryRouter>
  );
const press = async (element: HTMLElement) => {
  fireEvent.click(element);
  await act(async () => {
    for (let i = 0; i < 30; i++) await Promise.resolve();
  });
};
const rows = () => [...document.querySelectorAll<HTMLElement>('[data-recent]')];

describe('the start screen', () => {
  it('has no section with an empty list', () => {
    show(<Welcome />);
    expect(screen.queryByText('Recent')).toBeNull();
  });

  it('shows five, all with a press, each with its name, folder and when', async () => {
    fill(7);
    show(<Welcome />);
    await act(() => Promise.resolve());
    expect(rows()).toHaveLength(5);
    expect(rows()[0].tagName).toBe('BUTTON');
    expect(rows()[0].textContent).toContain('file 1.bineye');
    expect(rows()[0].textContent).toContain('C:\\Work\\headers');
    await press(screen.getByRole('button', { name: 'Show all' }));
    expect(rows()).toHaveLength(7);
    expect(screen.queryByRole('button', { name: 'Show all' })).toBeNull();
  });

  it('opens a document as Open does: the question about unsaved changes first', async () => {
    fill(1);
    openDocument(createEmptyDocument(), undefined, { unsaved: true });
    show(<Welcome />);
    await press(rows()[0]);
    expect(screen.getByText('Discard the changes to Untitled.words.bineye?')).toBeTruthy();
    expect(useViewStateStore.getState().file?.path).toBeUndefined();
    await press(screen.getByRole('button', { name: /discard/i }));
    expect(useViewStateStore.getState().file?.path).toBe('C:\\Work\\headers\\file 1.bineye');
    expect(screen.getByRole('status').textContent).toBe('/tools/words');
  });

  it('marks a missing file once that is known, and offers to take it out', async () => {
    fill(2);
    gone.add('C:\\Work\\headers\\file 1.bineye');
    show(<Welcome />);
    expect(screen.queryByText('Missing')).toBeNull();
    await act(async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });
    expect(within(rows()[0]).getByText('Missing')).toBeTruthy();
    await press(rows()[0]);
    expect(useViewStateStore.getState().file).toBeNull();
    await press(screen.getByRole('button', { name: 'Remove' }));
    expect(rows().map(row => row.dataset.recent)).toEqual(['id-2']);
  });

  it('in a sandbox, lets the user pick one it can’t see any more, and opens that', async () => {
    mockSandboxed = true;
    fill(2, '/home/lab/work');
    const path = '/home/lab/work\\file 1.bineye';
    gone.add(path);
    const showOpenDialog = jest.fn().mockResolvedValue({ success: true, path });
    Object.assign(window, { showOpenDialog });
    show(<Welcome />);
    await act(async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });
    expect(within(rows()[0]).getByText('Pick again')).toBeTruthy();
    await press(rows()[0]);
    await press(screen.getByRole('button', { name: 'Pick…' }));
    expect(showOpenDialog).toHaveBeenCalledWith('BinEye Files', '*.bineye', '/home/lab/work');
    expect(useViewStateStore.getState().file?.path).toBe(path);
    mockSandboxed = false;
  });

  it.each([
    ['doesn’t answer', () => (asleep = true)],
    ['can’t tell', () => unread.add('C:\\Work\\headers\\file 1.bineye')],
  ])('opens nothing from a computer that %s, and says so in seconds', async (_, away) => {
    fill(1);
    show(<Welcome />);
    await press(rows()[0]);
    act(() => closeDocument());
    away();
    const read = jest.spyOn(window as never, 'readFile');
    jest.useFakeTimers();
    await press(rows()[0]);
    await act(() => jest.advanceTimersByTimeAsync(4100));
    jest.useRealTimers();
    expect(read).not.toHaveBeenCalled();
    expect(showSnack).toHaveBeenCalledWith(i18n.t('messages.file.open.error'), {
      variant: 'error',
    });
    expect(useViewStateStore.getState().file).toBeNull();
  });

  it('shows its rows while a folder sleeps', () => {
    fill(3, '\\\\asleep\\share');
    asleep = true;
    show(<Welcome />);
    expect(rows()).toHaveLength(3);
    expect(screen.queryByText('Missing')).toBeNull();
  });
});

describe('the menu beside Open', () => {
  it.each([
    ['Words', () => <MainToolbar />],
    ['BitsMixer', () => <DocBar />],
  ])(
    '%s: there with documents only, and its last item clears the list once asked',
    async (_, bar) => {
      openDocument(createEmptyDocument(), undefined, { unsaved: false });
      const { unmount } = show(bar());
      expect(screen.queryByRole('button', { name: 'Recent documents' })).toBeNull();
      unmount();

      fill(3);
      show(bar());
      await press(screen.getByRole('button', { name: 'Recent documents' }));
      const items = screen.getAllByRole('menuitem');
      expect(items).toHaveLength(4);
      expect(items[0].textContent).toContain('file 1.bineye');
      expect(items[3].textContent).toBe('Clear the list…');
      await press(items[3]);
      expect(recentList().documents).toHaveLength(3);
      await press(screen.getByRole('button', { name: 'Cancel' }));
      expect(recentList().documents).toHaveLength(3);
      await press(screen.getByRole('button', { name: 'Recent documents' }));
      await press(screen.getByRole('menuitem', { name: 'Clear the list…' }));
      expect(
        screen.getByText('Are you sure you want to clear the recent opened files list?')
      ).toBeTruthy();
      await press(screen.getByRole('button', { name: 'Clear' }));
      expect(recentList().documents).toEqual([]);
      expect(screen.queryByRole('button', { name: 'Recent documents' })).toBeNull();
    }
  );
});

it('Settings: the switch is on at first, and off empties the list and keeps nothing', async () => {
  fill(2);
  show(<GeneralSection />);
  const keep = screen.getByRole<HTMLInputElement>('switch', {
    name: 'Keep a list of recent documents',
  });
  expect(keep.checked).toBe(true);
  await press(keep);
  await press(screen.getByRole('button', { name: 'Cancel' }));
  expect(recentList().documents).toHaveLength(2);
  expect(keep.checked).toBe(true);
  await press(keep);
  await press(screen.getByRole('button', { name: 'Turn off' }));
  expect(recentList()).toMatchObject({ keep: false, documents: [] });
  openDocument(createEmptyDocument(), { name: 'a.bineye', path: 'C:\\a.bineye' });
  await recentNoted();
  expect(recentList().documents).toEqual([]);
  await press(keep);
  expect(recentList().keep).toBe(true);
  // With nothing to lose there is no question
  await press(keep);
  expect(recentList().keep).toBe(false);
});

it('says when in as few words as tell it', () => {
  const now = new Date(2026, 11, 20, 15, 30).getTime();
  const when = (...date: [number, number, number, number, number]) =>
    whenText(i18n.t, new Date(...date).getTime(), now, 'en');
  expect(when(2026, 11, 20, 9, 5)).toBe('09:05');
  expect(when(2026, 11, 19, 23, 59)).toBe('Yesterday');
  expect(when(2026, 11, 2, 9, 5)).toBe('Dec 2');
  expect(when(2025, 11, 2, 9, 5)).toBe('Dec 2, 2025');
});
