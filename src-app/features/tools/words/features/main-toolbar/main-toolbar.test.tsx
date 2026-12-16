/**
 * Words' file row: what each part does and when it's enabled, and Close: to the start screen, after
 * the question when there are unsaved changes
 */
import '@i18n';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { DialogSystem } from '@shared/ui/dialog-system';
import { fileSystem } from '@utils/filesystem';
import { openPickedDocument } from '@features/tools/open-document';
import {
  addSheet,
  closeDocument,
  markSaved,
  newDocument,
  useDocumentStore,
  useViewStateStore,
} from '@/words/stores';
import { flushHistory } from '@/words/stores/history';
import { useViewChangesStore } from '@/words/stores/view-changes-store';
import { MainToolbar } from './main-toolbar';

jest.mock('@assets/wordsicon.svg?react', () => () => null, { virtual: true });
jest.mock('@assets/bitsmixericon.svg?react', () => () => null, { virtual: true });
jest.mock('@features/tools/open-document', () => ({
  ...jest.requireActual('@features/tools/open-document'),
  openPickedDocument: jest.fn(() => Promise.resolve()),
}));

/** Whether a document was there as the start screen first showed */
let behind: boolean | null = null;

function Start() {
  behind ??= useViewStateStore.getState().file !== null;
  return null;
}

function Place() {
  return <output>{useLocation().pathname}</output>;
}

const button = (name: string) => screen.getByRole('button', { name });
const press = async (name: string) => {
  await act(async () => {
    fireEvent.click(button(name));
    await Promise.resolve();
  });
};
const choose = async (menu: string, name: string) => {
  await press(menu);
  await act(async () => {
    fireEvent.click(screen.getByRole('menuitem', { name }));
    await Promise.resolve();
  });
};
const sheetTypes = () => {
  const { sheets, sheetOrder } = useDocumentStore.getState();
  return sheetOrder.map(id => sheets[id].type);
};
const place = () => screen.getByRole('status').textContent;
const file = () => useViewStateStore.getState().file;
const saved = { name: 'a.words.bineye', path: 'C:\\a.words.bineye' };
const NEW_MENU = 'New document of a kind';
const SAVE_MENU = 'More ways to save';

beforeEach(() => {
  behind = null;
  newDocument();
  render(
    <MemoryRouter initialEntries={['/tools/words']}>
      <Routes>
        <Route path="/" element={<Start />} />
        <Route path="/tools/words" element={<MainToolbar />} />
      </Routes>
      <Place />
      <DialogSystem />
    </MemoryRouter>
  );
});
afterEach(() => {
  act(closeDocument);
  jest.restoreAllMocks();
});

describe('the actions', () => {
  it('New makes a number sheet; its menu a sheet of the kind chosen', async () => {
    act(() => void addSheet('calculator'));
    act(() => markSaved(saved));
    await press('New');
    expect(sheetTypes()).toEqual(['number']);
    expect(file()?.path).toBeUndefined();
    await choose(NEW_MENU, 'Calculator');
    expect(sheetTypes()).toEqual(['calculator']);
    await choose(NEW_MENU, 'Numbers');
    expect(sheetTypes()).toEqual(['number']);
  });

  it('New from the menu asks about changes first', async () => {
    act(() => void addSheet('number'));
    await choose(NEW_MENU, 'Calculator');
    await press('Cancel');
    expect(sheetTypes()).toEqual(['number', 'number']);
  });

  it('Open picks a file', async () => {
    await press('Open');
    expect(openPickedDocument).toHaveBeenCalledTimes(1);
  });

  it('Open asks about Words’ changes only when the file is for Words', async () => {
    act(() => void addSheet('number'));
    await press('Open');
    expect(screen.queryByRole('dialog')).toBeNull();

    const confirm = jest.mocked(openPickedDocument).mock.lastCall?.[1];
    await expect(confirm?.('bitsmixer')).resolves.toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();

    act(() => void confirm?.('words'));
    expect(screen.getByRole('dialog', { name: 'Unsaved Changes' })).toBeInTheDocument();
    await press('Cancel');
  });

  it('Save writes the document’s file; Save As asks where', async () => {
    const save = jest
      .spyOn(fileSystem, 'saveFile')
      .mockResolvedValue({ success: true, fileHandle: saved });
    act(() => markSaved(saved));
    act(() => void addSheet('number'));
    await press('Save');
    await waitFor(() => expect(useViewStateStore.getState().isUnsaved).toBe(false));
    await choose(SAVE_MENU, 'Save As');
    expect(save.mock.calls.map(([, target]) => target?.path)).toEqual([saved.path, undefined]);
  });

  it('in a browser, Save writes through the handle of the save before; Save As does not', async () => {
    const handle = { name: 'a.words.bineye' } as FileSystemFileHandle;
    const save = jest
      .spyOn(fileSystem, 'saveFile')
      .mockResolvedValue({ success: true, fileHandle: { name: handle.name, handle } });
    await press('Save');
    act(() => void addSheet('number'));
    await press('Save');
    await choose(SAVE_MENU, 'Save As');
    expect(save.mock.calls.map(([, target]) => target?.handle)).toEqual([
      undefined,
      handle,
      undefined,
    ]);
  });
});

describe('when each is enabled', () => {
  it('a document nobody touched can be saved: it has no file yet', () => {
    expect(button('Save')).toBeEnabled();
  });

  it('a saved one can be saved again after a change or another view; Save As always', () => {
    act(() => markSaved(saved));
    expect(button('Save')).toBeDisabled();
    expect(button(SAVE_MENU)).toBeEnabled();
    expect(screen.queryByRole('img', { name: 'Unsaved changes' })).toBeNull();
    act(() => useViewChangesStore.getState().setViewChanged(true));
    expect(button('Save')).toBeEnabled();
    expect(screen.queryByRole('img', { name: 'Unsaved changes' })).toBeNull();
    act(() => markSaved(saved));
    act(() => {
      addSheet('number');
      flushHistory();
    });
    expect(button('Save')).toBeEnabled();
    expect(screen.getByRole('img', { name: 'Unsaved changes' })).toBeInTheDocument();
  });

  it('Undo and Redo follow the steps', () => {
    expect(button('Undo')).toBeDisabled();
    act(() => {
      addSheet('number');
      flushHistory();
    });
    fireEvent.click(screen.getByRole('button', { name: /^Undo / }));
    expect(sheetTypes()).toEqual(['number']);
    expect(screen.getByRole('button', { name: /^Redo / })).toBeEnabled();
  });
});

describe('Close', () => {
  it('a document nobody touched closes with no question, once the start screen shows', async () => {
    await press('Close');
    expect(place()).toBe('/');
    expect(behind).toBe(true);
    expect(file()).toBeNull();
  });

  it('asks about changes: Cancel stays, Discard goes', async () => {
    act(() => void addSheet('number'));
    await press('Close');
    await press('Cancel');
    expect(place()).toBe('/tools/words');
    expect(file()).not.toBeNull();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await press('Close');
    await press('Discard');
    expect(place()).toBe('/');
    expect(file()).toBeNull();
  });

  it('asks again after a question left with Escape', async () => {
    act(() => void addSheet('number'));
    await press('Close');
    await act(async () => {
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(place()).toBe('/tools/words');
    await press('Close');
    await press('Discard');
    expect(place()).toBe('/');
  });

  it('waits for a save: what it wrote isn’t asked about, and its file doesn’t come back', async () => {
    let wrote: (result: { success: true; fileHandle: typeof saved }) => void = () => undefined;
    jest.spyOn(fileSystem, 'saveFile').mockReturnValue(new Promise(resolve => (wrote = resolve)));
    act(() => void addSheet('number'));
    await press('Save');
    await press('Close');
    expect(place()).toBe('/tools/words');
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => {
      wrote({ success: true, fileHandle: saved });
      await Promise.resolve();
    });
    await waitFor(() => expect(place()).toBe('/'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(file()).toBeNull();
  });
});
