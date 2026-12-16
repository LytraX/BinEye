/**
 * The start screen (docs/en/architecture/START_SCREEN.md): what each button opens and where it
 * goes, and the question each asks first when its tool has unsaved changes.
 */
import '@i18n';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { DialogSystem } from '@shared/ui/dialog-system';
import { BITSMIXER_MIMETYPE } from '@shared/format/bitsmixer/schema';
import { examples, type Example } from '@features/examples';
import { takeOpenRequests, type OpenRequest } from '@features/tools/bitsmixer/open-request';
import { BM_SESSION_KEY } from '@features/tools/bitsmixer/features/document/session-record';
import { parseFixture } from '@/words/stores/format-test-utils';
import { closeDocument, openDocument, useDocumentStore, useViewStateStore } from '@/words/stores';
import { readFixture } from '@shared/format/test-utils';
import { fileSystem } from '@utils/filesystem';
import { Welcome } from './welcome';

// The icons are Vite's `?react` SVG components, which Jest has no transform for
jest.mock('@assets/wordsicon.svg?react', () => () => null, { virtual: true });
jest.mock('@assets/bitsmixericon.svg?react', () => () => null, { virtual: true });

let requests: OpenRequest[];

beforeEach(() => {
  localStorage.clear();
  requests = [];
  void takeOpenRequests(request => {
    requests.push(request);
    return Promise.resolve();
  });
});

afterEach(() => {
  closeDocument();
  jest.restoreAllMocks();
});

function Place() {
  return <output>{useLocation().pathname}</output>;
}

function show() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Welcome />
      <Place />
      <DialogSystem />
    </MemoryRouter>
  );
}

const place = () => screen.getByRole('status').textContent;
const button = (name: RegExp | string) => screen.getByRole('button', { name });
const press = async (name: RegExp | string) => {
  await act(async () => {
    fireEvent.click(button(name));
    await Promise.resolve();
  });
};
const sheets = () => {
  const { sheets: all, sheetOrder } = useDocumentStore.getState();
  return sheetOrder.map(id => all[id]);
};

const WORDS_QUESTION = 'You have unsaved changes. Do you want to discard them?';
const BM_QUESTION = 'Discard the changes to Case 7?';

const changeWords = () =>
  openDocument(parseFixture('1.5.4/document.words.bineye'), undefined, { unsaved: true });
const changeBitsMixer = () =>
  localStorage.setItem(
    BM_SESSION_KEY,
    JSON.stringify({ docId: 'd', name: 'Case 7', work: true, dirty: true })
  );

describe('a new document', () => {
  it.each([
    [/^Numbers/, 'number'],
    [/^Calculator wire/, 'calculator'],
  ])('%s: Words with one sheet of it, with nothing to save', async (name, type) => {
    show();
    await press(name);
    expect(sheets().map(sheet => sheet.type)).toEqual([type]);
    expect(useViewStateStore.getState()).toMatchObject({ isNew: true, isUnsaved: false });
    expect(place()).toBe('/tools/words');
  });

  it('BitsMixer: a new one of its own', async () => {
    show();
    await press(/^BitsMixer decode/);
    expect(requests).toEqual([{ new: true }]);
    expect(place()).toBe('/tools/bitsmixer');
  });
});

describe('the examples', () => {
  it('each has a card, and the filter leaves one kind’s', () => {
    const { container } = show();
    const shown = () =>
      [...container.querySelectorAll<HTMLElement>('[data-start-example]')].map(
        card => card.dataset.startExample
      );
    const ofKind = (kind: string) => examples.filter(e => e.kind === kind).map(e => e.id);

    expect(shown()).toEqual(examples.map(({ id }) => id));
    for (const { title, line } of examples) {
      expect(button(`${title} ${line}`)).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole('radio', { name: 'Calculator' }));
    expect(shown()).toEqual(ofKind('calculator'));
    fireEvent.click(screen.getByRole('radio', { name: 'BitsMixer' }));
    expect(shown()).toEqual(ofKind('bitsmixer'));
    fireEvent.click(screen.getByRole('radio', { name: 'All' }));
    expect(shown()).toHaveLength(examples.length);
    // No filter for a kind without an example
    expect(screen.queryByRole('radio', { name: 'Numbers' })).toBeNull();
  });

  it('a calculator’s opens as a new document with no changes', async () => {
    show();
    await press(/^Full adder/);
    await waitFor(() => expect(place()).toBe('/tools/words'));
    expect(sheets().map(sheet => sheet.displayName)).toEqual(['Full adder']);
    expect(useViewStateStore.getState()).toMatchObject({
      file: { name: 'Untitled.words.bineye' },
      isNew: true,
      isUnsaved: false,
    });
  });

  it('BitsMixer’s is handed to the tool', async () => {
    show();
    await press(/^Post-quantum cryptography/);
    await waitFor(() => expect(place()).toBe('/tools/bitsmixer'));
    expect(requests).toEqual([
      {
        example: 'post-quantum-encryption',
        document: expect.objectContaining({ tool: 'bitsmixer' }) as unknown,
      },
    ]);
  });
});

describe('an example whose document comes late', () => {
  /** Holds the example's document back until it's let go */
  const holdBack = (id: string) => {
    const example = examples.find(e => e.id === id) as Example;
    const { load } = example;
    let letGo!: () => void;
    const held = new Promise<void>(resolve => (letGo = resolve));
    jest.spyOn(example, 'load').mockImplementation(() => held.then(load));
    return async () => {
      await act(async () => {
        letGo();
        await load();
        await new Promise(resolve => setTimeout(resolve));
      });
    };
  };

  it('asks about changes made while it was read', async () => {
    const arrive = holdBack('full-adder');
    show();
    await press(/^Full adder/);
    changeWords();
    const before = sheets();
    await arrive();
    expect(screen.getByText(WORDS_QUESTION)).toBeInTheDocument();
    await press('Cancel');
    expect(sheets()).toEqual(before);
    expect(place()).toBe('/');
  });

  it('the last one pressed opens, whichever comes first', async () => {
    const arrive = holdBack('full-adder');
    show();
    await press(/^Full adder/);
    await press(/^Fixed-point number/);
    await waitFor(() => expect(place()).toBe('/tools/words'));
    await arrive();
    expect(sheets().map(sheet => sheet.displayName)).toEqual(['Fixed-point number']);
  });

  it('opens nothing once the screen was left', async () => {
    const arrive = holdBack('full-adder');
    const view = show();
    await press(/^Full adder/);
    changeWords();
    const before = sheets();
    view.unmount();
    await arrive();
    expect(sheets()).toEqual(before);
  });
});

describe('unsaved changes', () => {
  const words = [/^Numbers/, /^Calculator wire/, /^IPv4 mask/];
  const bitsmixer = [/^BitsMixer decode/, /^AES encrypt/];

  it.each(words)('Words: %s asks, and Cancel leaves everything', async name => {
    changeWords();
    const before = sheets();
    show();
    await press(name);
    expect(screen.getByText(WORDS_QUESTION)).toBeInTheDocument();
    await press('Cancel');
    expect(sheets()).toEqual(before);
    expect(useViewStateStore.getState().isUnsaved).toBe(true);
    expect(place()).toBe('/');
  });

  it.each(words)('Words: %s goes on after Discard', async name => {
    changeWords();
    show();
    await press(name);
    await press('Discard');
    await waitFor(() => expect(place()).toBe('/tools/words'));
    expect(useViewStateStore.getState()).toMatchObject({ isNew: true, isUnsaved: false });
  });

  it.each(bitsmixer)('BitsMixer: %s asks, and Cancel leaves everything', async name => {
    changeBitsMixer();
    show();
    await press(name);
    expect(screen.getByText(BM_QUESTION)).toBeInTheDocument();
    await press('Cancel');
    expect(requests).toEqual([]);
    expect(place()).toBe('/');
  });

  it.each(bitsmixer)('BitsMixer: %s goes on after Discard', async name => {
    changeBitsMixer();
    show();
    await press(name);
    await press('Discard');
    await waitFor(() => expect(place()).toBe('/tools/bitsmixer'));
    expect(requests).toHaveLength(1);
  });

  it('the other tool’s aren’t asked about, and stay', async () => {
    changeWords();
    const before = sheets();
    show();
    await press(/^BitsMixer decode/);
    expect(place()).toBe('/tools/bitsmixer');
    expect(sheets()).toEqual(before);
    expect(useViewStateStore.getState().isUnsaved).toBe(true);
  });
});

describe('Open a file', () => {
  const handle = { name: 'a.words.bineye' } as FileSystemFileHandle;
  const pick = (name: string, text: string) => {
    const file = new File([text], name);
    // jsdom's File has no arrayBuffer or text
    const bytes = new TextEncoder().encode(text);
    const part = (from = 0, to = bytes.length) => ({
      arrayBuffer: () => Promise.resolve(bytes.slice(from, to).buffer),
    });
    Object.assign(file, { ...part(), slice: part, text: () => Promise.resolve(text) });
    jest.spyOn(fileSystem, 'pickFile').mockResolvedValue({ name, file } as never);
    jest
      .spyOn(fileSystem, 'readPicked')
      .mockResolvedValue({ content: text, fileHandle: { name, handle } });
    return file;
  };
  const wordsFile = () => pick('a.words.bineye', readFixture('1.5.4/document.words.bineye'));
  // Its container's first bytes: a ZIP whose first entry is its type
  const bmFile = () => {
    const header = String.fromCharCode(0x50, 0x4b, 3, 4) + '\0'.repeat(22) + '\b\0\0\0';
    return pick('a.bineye', `${header}mimetype${BITSMIXER_MIMETYPE}`);
  };

  it('Words’ document opens in Words, saved', async () => {
    wordsFile();
    show();
    await press('Open a file…');
    await waitFor(() => expect(place()).toBe('/tools/words'));
    expect(useViewStateStore.getState()).toMatchObject({
      // Save writes to the file that was opened
      file: { name: 'a.words.bineye', handle },
      isNew: false,
      isUnsaved: false,
    });
  });

  it('BitsMixer’s goes to BitsMixer', async () => {
    const file = bmFile();
    show();
    await press('Open a file…');
    await waitFor(() => expect(place()).toBe('/tools/bitsmixer'));
    expect(requests).toEqual([{ file, handle: null, asked: true }]);
  });

  it('asks about the changes of the tool the file is for, not of the other', async () => {
    changeWords();
    changeBitsMixer();
    const before = sheets();
    show();

    bmFile();
    await press('Open a file…');
    expect(await screen.findByText(BM_QUESTION)).toBeInTheDocument();
    await press('Cancel');
    await waitFor(() => expect(screen.queryByText(BM_QUESTION)).toBeNull());

    wordsFile();
    await press('Open a file…');
    expect(await screen.findByText(WORDS_QUESTION)).toBeInTheDocument();
    await press('Cancel');

    expect(requests).toEqual([]);
    expect(sheets()).toEqual(before);
    expect(place()).toBe('/');
  });
});
