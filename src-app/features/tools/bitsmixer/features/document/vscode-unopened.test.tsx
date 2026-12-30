/**
 * A document that VS Code's editor can't open: the sheet says why, and nothing of the empty sheet
 * behind it reaches the extension, so its file is never replaced
 */
import '@i18n';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createManifest, serializeManifest } from '@shared/format/bitsmixer';
import type { BmAsk, BmInit, BmRequest } from '@shared/tools/bitsmixer/vscode/protocol';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { flushHistory } from '@/bitsmixer/stores/history';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { ReopenNotice } from '@/bitsmixer/features/sheets/bitsmixer-sheet/reopen-notice';
import { documents } from './document';
import * as host from './vscode-host';
import { runtime } from '@/bitsmixer/engine/runtime';

// Vite's `?react` SVG components, which Jest has no transform for
jest.mock('@assets/wordsicon.svg?react', () => () => null, { virtual: true });
jest.mock('@assets/bitsmixericon.svg?react', () => () => null, { virtual: true });
jest.mock('@utils/system', () => ({
  ...jest.requireActual<object>('@utils/system'),
  isVSCode: true,
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({ runtime: { ensureClient: jest.fn() } }));
jest.mock('./links', () => ({
  focusCheck: jest.fn(),
  installFocusChecks: jest.fn(),
  parentDir: jest.fn(() => '/sheets'),
  resolveAll: jest.fn(),
  setTrusted: jest.fn(),
}));
jest.mock('./vscode-host', () => ({
  ...jest.requireActual<object>('./vscode-host'),
  connect: jest.fn(),
  request: jest.fn(),
  onAsk: jest.fn(),
  onEvent: jest.fn(),
  serve: jest.fn(),
  unserve: jest.fn(),
  copyIn: jest.fn(),
}));
jest.mock('./web-storage', () => ({
  editorHandle: (name: string) => Promise.resolve({ name }),
  removeEditorEntry: () => Promise.resolve(),
  sweepEditors: () => Promise.resolve(),
}));

const NAME = 'sheet.bitsmixer.bineye';
const PATH = `/sheets/${NAME}`;
const good = serializeManifest(createManifest('sheet'));

/** What the file and the backup give: a manifest, or the error their opening ends with */
let file: string | Error;
let backup: string | Error | null;
let size: number;
/** What the extension says to a page that opened the document */
let refusal: Error | null;
const asked: BmRequest[] = [];
const reported = () =>
  asked.flatMap(r => (['opened', 'edit', 'unsaved'].includes(r.op) ? [r.op] : []));

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation();
  asked.length = 0;
  file = good;
  backup = null;
  size = 15;
  const stamp = { size, mtime: '2026-01-01T00:00:00Z' };
  const read = (what: string) => (what === 'backup' ? backup : file);
  jest.mocked(host.connect).mockImplementation(() =>
    Promise.resolve<BmInit>({
      name: NAME,
      path: PATH,
      untitled: false,
      trusted: true,
      platform: 'posix',
      file: stamp,
      backup: backup === null ? null : { gen: 'abc', size: 42 },
    })
  );
  refusal = null;
  jest.mocked(host.request).mockImplementation((request: BmRequest) => {
    asked.push(request);
    if (request.op === 'opened' && refusal) return Promise.reject(refusal);
    if (request.op !== 'open') return Promise.resolve({});
    const content = read(request.what);
    if (content instanceof host.VscodeHostError) return Promise.reject(content);
    return Promise.resolve({ token: request.what, ...stamp, size });
  });
  jest.spyOn(runtime, 'ensureClient').mockResolvedValue({
    openFile: ({ name }: { name: string }) => Promise.resolve({ file: name }),
    closeFile: () => Promise.resolve(),
    docClose: () => Promise.resolve(),
    docOpen: (_doc: string, name: string) => {
      const content = read(name.startsWith('work') ? 'backup' : 'file');
      if (typeof content !== 'string') return Promise.reject(content ?? new Error('no backup'));
      return Promise.resolve({ manifest: content, entries: [], fileSize: 42 });
    },
  } as unknown as Awaited<ReturnType<typeof runtime.ensureClient>>);
});

/** The page's answer to what the extension asks */
const ask = (a: BmAsk) => {
  const [answer] = jest.mocked(host.onAsk).mock.lastCall ?? [];
  return answer ? answer(a) : Promise.reject(new Error('the page doesn’t listen'));
};
const why = () => screen.getByRole('alert').textContent;
const closed = () => useDocStore.getState().busy === null;

function addNode(): void {
  useSheetStore.getState().addNode({ kind: 'monitor.text' }, { x: 0, y: 0 });
  flushHistory();
}

/** Opens the document of the one page, as its start and Retry do */
async function open(): Promise<void> {
  documents.start();
  await documents.retryReopen();
  render(<ReopenNotice />);
}

const damaged = () => new BmError('document', 'noDirectory', { reason: 'noDirectory' });
const newer = JSON.stringify({ ...createManifest('sheet'), version: 99 });

it.each<[string, () => string | Error, string]>([
  ['cut short', damaged, 'its directory is missing'],
  ['of a newer version', () => newer, 'a newer version of BinEye (format 99)'],
  ['with a manifest that isn’t one', () => '{"sheets":7}', 'This isn’t a BitsMixer sheet'],
  ['gone', () => new host.VscodeHostError('missing'), `The file isn’t at ${PATH} any more.`],
  ['locked', () => new host.VscodeHostError('locked'), `Another program is using ${PATH}.`],
  ['written while it’s read', () => new host.VscodeHostError('short'), 'changed while BinEye read'],
])('a file %s is said, and nothing is written for it', async (_, content, words) => {
  file = content();
  await open();
  expect(why()).toContain(`BinEye couldn’t open ${NAME}`);
  expect(why()).toContain(words);
  addNode();
  await documents.flush();
  await expect(ask({ op: 'save', saveAs: false })).rejects.toThrow('not open');
  await expect(ask({ op: 'save', saveAs: true })).rejects.toThrow('not open');
  await expect(ask({ op: 'backup', have: null })).rejects.toThrow('not open');
  expect(reported()).toEqual([]);

  // Repaired outside: Retry opens it, and it's the document again
  file = good;
  fireEvent.click(screen.getByText('Retry'));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  await waitFor(() => expect(closed()).toBe(true));
  expect(reported()).toEqual(['opened']);
  addNode();
  expect(reported()).toEqual(['opened', 'edit']);
});

it('an older version from source control is said, with nothing to try again', async () => {
  file = new host.VscodeHostError('notOnDisk');
  await open();
  expect(why()).toContain('can’t show an older version from source control');
  expect(screen.queryByText('Retry')).toBeNull();
  await expect(ask({ op: 'save', saveAs: true })).rejects.toThrow('not open');
});

it('an empty file is a new sheet', async () => {
  size = 0;
  await open();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(asked).toContainEqual({ op: 'opened', from: 'new' });
});

it('an empty file that the extension finds filled meanwhile isn’t one', async () => {
  size = 0;
  refusal = new host.VscodeHostError('short');
  await open();
  expect(why()).toContain('changed while BinEye read');
  await expect(ask({ op: 'save', saveAs: false })).rejects.toThrow('not open');
});

it('a file that can’t be read again at a revert', async () => {
  await open();
  file = damaged();
  await act(() => expect(ask({ op: 'revert' })).rejects.toThrow('noDirectory'));
  expect(why()).toContain('its directory is missing');
  await expect(ask({ op: 'save', saveAs: false })).rejects.toThrow('not open');
});

it('a backup that can’t be read keeps the file closed until the user goes without it', async () => {
  backup = damaged();
  await open();
  expect(why()).toContain('The unsaved changes can’t be read');
  expect(why()).toContain('Your unsaved edits are kept.');
  expect(asked.some(r => r.op === 'open' && r.what === 'document')).toBe(false);
  await expect(ask({ op: 'backup', have: null })).rejects.toThrow('not open');
  await act(() => documents.openWithoutKept());
  expect(asked).toContainEqual({ op: 'opened', from: 'file' });
  expect(screen.queryByRole('alert')).toBeNull();
});

it.each<[string, { size: number; mtime: string } | null]>([
  ['an older file', { size: 14, mtime: '2025-01-01T00:00:00Z' }],
  ['an empty file', null],
])('unsaved changes made over %s are shown as changes to the file there is', async (_, over) => {
  backup = JSON.stringify({ ...createManifest('sheet'), vscodeBase: over });
  await open();
  expect(asked).toContainEqual({ op: 'opened', from: 'backup', over });
  // No step undoes them: the sheet as it was before isn't what the file holds
  expect(reported()).toEqual(['opened', 'unsaved']);
  expect(useDocStore.getState().message?.text).toContain('The file has changed since then');
});

it('an extension of another version is said in place of the sheet', async () => {
  jest.mocked(host.connect).mockRejectedValue(new host.VscodeHostError('protocol', '4, not 5'));
  await open();
  expect(why()).toContain('This editor doesn’t match the BinEye extension (4, not 5)');
});
