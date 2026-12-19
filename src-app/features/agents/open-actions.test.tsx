/** What an agent does with documents as a whole, with the page's own stores, router and dialog */
import '@testing-library/jest-dom';
import '@i18n';
import { TextDecoder, TextEncoder } from 'node:util';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { createEmptyDocument, serializeDocument } from '@shared/format/words';
import type { StandIn } from '@shared/headless/test-host';
import { VERSION } from '@shared/headless/version';
import { DialogSystem } from '@shared/ui/dialog-system';
import { useDialogStore } from '@shared/ui/dialog-system/store';
import { listenForOpenRequests } from '@/bitsmixer/features/document/open';
import { documents } from '@/bitsmixer/features/document/document';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { BM_SESSION_KEY } from '@/bitsmixer/features/document/session-record';
import '@features/tools/words/open-document-source';
import {
  closeDocument,
  openDocument,
  useCalculatorStore,
  useDocumentStore,
  useViewStateStore,
} from '@/words/stores';
import { useRememberLastTool } from '@features/index-controller/use-remember-last-tool';
import { fileSystem } from '@utils/filesystem';
import { hostStorage } from '@utils/store/host-storage';
import { markLoad } from '@utils/load-marks';
import { AgentNavigation } from './agent-navigation';
import { connectPage, TestAgent } from './agent-test-utils';

Object.assign(globalThis, { TextDecoder, TextEncoder });

jest.mock('@features/start-questions/nothing-asks', () => ({
  untilNothingAsks: () => Promise.resolve(),
}));

const FILE = '/work/report.words.bineye';
const encoder = new TextEncoder();
let at = '';
function Page() {
  at = useLocation().pathname;
  useRememberLastTool();
  return null;
}

/** What the page wrote, by its path */
const written: Record<string, string> = {};

beforeAll(() => {
  markLoad('react-commit');
  markLoad('doc-restored');
  connectPage();
  Object.assign(window, {
    readFile: () =>
      Promise.resolve({ success: true, data: serializeDocument(createEmptyDocument()) }),
  });
  jest.spyOn(fileSystem, 'writeSaveFile').mockImplementation(({ path = '' }, data) => {
    if (path.includes('full')) return Promise.resolve({ success: false, error: 'no space' });
    written[path] = data as string;
    return Promise.resolve({ success: true });
  });
  void listenForOpenRequests();
});

beforeEach(async () => {
  for (const path of Object.keys(written)) delete written[path];
  closeDocument();
  await documents.newDocument();
  render(
    <MemoryRouter initialEntries={['/']}>
      <Page />
      <AgentNavigation />
      <DialogSystem />
    </MemoryRouter>
  );
});

function agent(more: StandIn = {}, name = 'Claude Code') {
  const one = new TestAgent(
    {
      folders: ['/work', '/out'],
      allowed: { read: ['/work'], write: ['/out'] },
      files: { [FILE]: Uint8Array.from(encoder.encode(serializeDocument(createEmptyDocument()))) },
      ...more,
    },
    {},
    name
  );
  globalThis.bineyeHost.guardFolders(['/work'], ['/out']);
  return one;
}
const call = (one: TestAgent, tool: string, args: object = {}) =>
  act(() => (QUESTIONS.has(tool) ? one.call(tool, args) : one.finish(tool, args)));
/** Those whose question the user answers only after the call */
const QUESTIONS = new Set(['save_document']);

/** The user's own document in Words, from a file */
function userOpens(): void {
  act(() => openDocument(createEmptyDocument(), { name: 'report.words.bineye', path: FILE }));
}
const userChanges = () =>
  act(() => {
    const [id] = useDocumentStore.getState().sheetOrder;
    useDocumentStore.getState().renameSheet(id, `Mine ${Math.random()}`);
  });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('a new document', () => {
  it.each(['bitsmixer', 'words'])('opens in a window with a place for it: %s', async tool => {
    const one = agent();
    const made = await call(one, 'create_document', { tool, sheet: ' Sums ' });
    expect(made).toMatchObject({ window: 'w1', tool, sheet: 'Sums' });
    expect(made.started).toBeUndefined();
    await waitFor(() => expect(at).toBe(`/tools/${tool}`));
    const { windows = [] } = await call(one, 'list_open');
    expect(windows[0].documents).toMatchObject([
      { id: made.openId, tool, onScreen: true, unsaved: false, shown: { name: 'Sums' } },
    ]);
    // It's a document though nobody touched it: the next goes elsewhere
    const revision = { document: made.openId, revision: made.revision };
    const edited = await call(one, 'edit_document', {
      ...revision,
      edits: [{ do: 'add_sheet', name: 'Two', ...(tool === 'words' ? { type: 'number' } : {}) }],
    });
    expect(edited.error).toBeUndefined();
  });

  it('never takes the place of one the user has: it gets a window of its own', async () => {
    userOpens();
    const windows: NonNullable<StandIn['windows']> = {};
    const started: boolean[] = [];
    const one = agent({
      startsApp: fresh => {
        started.push(fresh);
        windows.w2 = ({ type }) => {
          const result =
            type === 'create'
              ? { id: 'words-0123456789' }
              : type === 'document'
                ? {
                    name: 'New',
                    tool: 'words',
                    revision: 'words-0123456789-1',
                    stamp: '1',
                    content: '{}',
                  }
                : { documents: [] };
          return { outcome: 'answered', app: VERSION, result };
        };
        Object.assign(globalThis.bineyeHost, {
          windows: () => ['w1', 'w2'],
        });
        const ask = globalThis.bineyeHost.askWindows.bind(globalThis.bineyeHost);
        globalThis.bineyeHost.askWindows = (request, to, ...rest) =>
          to.flatMap(window =>
            window === 'w2'
              ? [
                  {
                    window,
                    ...(windows.w2(JSON.parse(request) as never, one.log) as never as object),
                  },
                ]
              : ask(request, [window], ...rest)
          ) as never;
        return true;
      },
    });
    const made = await call(one, 'create_document', { tool: 'words' });
    expect(made).toMatchObject({ window: 'w2', started: true, openId: 'words-0123456789' });
    expect(started).toEqual([true]);
    expect(useViewStateStore.getState().file?.path).toBe(FILE);
  });

  it('counts BitsMixer’s last document before its first visit as the user’s', async () => {
    const { placeFor } = await import('./open-documents');
    expect(placeFor('bitsmixer')).toBe('free');
    useDocStore.getState().set({ reopen: { name: 'a', reason: 'missing' } as never });
    expect(placeFor('bitsmixer')).toBe('taken');
    useDocStore.getState().set({ reopen: null });
    hostStorage.removeItem(BM_SESSION_KEY);
  });

  it('takes a path or a tool, not both', async () => {
    const reply = await call(agent(), 'create_document', {
      tool: 'words',
      document: '/out/a.bineye',
    });
    expect(reply.error?.key).toBe('mcp.app.toolOrPath');
  });
});

describe('a file', () => {
  it('opens once, and comes to the front where it is open', async () => {
    const one = agent();
    const opened = await call(one, 'open_app', { document: FILE });
    expect(opened).toMatchObject({ window: 'w1', front: true, document: 'report.words.bineye' });
    const inApp = agent({ inApp: [FILE] });
    const again = await call(inApp, 'open_app', { document: FILE });
    expect(again).toMatchObject({ window: 'w1', openId: opened.openId });
    expect(inApp.log.asked.some(({ type }) => type === 'open')).toBe(false);
  });

  it('is refused outside the allowed folders, before any window hears of it', async () => {
    const one = agent({ files: { '/private/a.bineye': 'secret' } });
    const reply = await call(one, 'open_app', { document: '/private/a.bineye' });
    expect(reply.error?.key).toContain('outside');
    expect(one.log.asked).toEqual([]);
  });

  it('that isn’t a document says so, and leaves nothing open', async () => {
    const before = window.readFile;
    window.readFile = () => Promise.resolve({ success: true, data: 'no' });
    const one = agent();
    const reply = await call(one, 'open_app', { document: FILE });
    window.readFile = before;
    expect(reply.error?.key).toBe('mcp.app.notOpenedFile');
    expect((await call(one, 'list_open')).windows?.[0].documents).toEqual([]);
  });
});

describe('a save', () => {
  it('asks the user once for each document, and saves after a yes', async () => {
    userOpens();
    userChanges();
    const one = agent();
    const id = await act(() => one.idOf('words'));
    // The server here can't wait: it hears that the question is on the screen
    const first = await call(one, 'save_document', { document: id });
    expect(first.error?.key).toBe('mcp.app.saveWaiting');
    expect(await screen.findByText('Let Claude Code save to report.words.bineye?')).toBeVisible();
    expect(written).toEqual({});
    press('Save');
    await waitFor(() => expect(useDialogStore.getState().open).toBe(false));
    const saved = await act(() => one.finish('save_document', { document: id }));
    expect(saved).toMatchObject({ openId: id, file: FILE });
    expect(written[FILE]).toBeDefined();
    expect(useViewStateStore.getState().isUnsaved).toBe(false);
    userChanges();
    expect((await act(() => one.finish('save_document', { document: id }))).error).toBeUndefined();
    // Another agent is asked about anew
    const other = agent({}, 'Other');
    const refused = await call(other, 'save_document', { document: id });
    expect(refused.error?.key).toBe('mcp.app.saveWaiting');
    await screen.findByText('Let Other save to report.words.bineye?');
    press('Don’t save');
    await waitFor(() => expect(useDialogStore.getState().open).toBe(false));
    const again = await call(other, 'save_document', { document: id });
    expect(again.error?.key).toBe('mcp.app.saveRefused');
  });

  it('goes into a new file where the agent may write, with no question from then on', async () => {
    const one = agent();
    const { openId, revision } = await call(one, 'create_document', { tool: 'words' });
    const save = (more: object) =>
      act(() => one.finish('save_document', { document: openId, ...more }));
    expect((await save({})).error?.key).toBe('mcp.app.noFile');
    expect((await save({ path: '/work/a.bineye' })).error?.key).toContain('readOnly');
    expect((await save({ path: '/out/a.bitsmixer.bineye' })).error?.key).toContain('extension');
    const saved = await save({ path: '/out/a.bineye' });
    expect(saved).toMatchObject({ file: '/out/a.bineye', openId, revision });
    expect((await save({})).error).toBeUndefined();
    expect(useDialogStore.getState().open).toBe(false);
  });

  it('that fails says why in the app’s words, and leaves it unsaved', async () => {
    const one = agent();
    const { openId } = await call(one, 'create_document', { tool: 'words' });
    const error = jest.spyOn(console, 'error').mockImplementation();
    const reply = await act(() =>
      one.finish('save_document', { document: openId, path: '/out/full.bineye' })
    );
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
    expect(reply.error?.key).toBe('mcp.app.notSaved');
    expect(useViewStateStore.getState().file?.path).toBeUndefined();
  });
});

describe('a close', () => {
  it('leaves a document with changes open until it hears what to do with them', async () => {
    userOpens();
    userChanges();
    const one = agent();
    const id = await act(() => one.idOf('words'));
    const unsaved = await call(one, 'close_document', { document: id });
    expect(unsaved.error?.key).toBe('mcp.app.unsaved');
    expect(useViewStateStore.getState().file?.path).toBe(FILE);
    const closed = await act(() =>
      one.finish('close_document', { document: id, changes: 'discard' })
    );
    expect(closed).toMatchObject({ closed: true });
    expect(written).toEqual({});
    expect((await call(one, 'describe_document', { document: id })).error?.key).toBe(
      'mcp.app.documentGone'
    );
  });

  it('shows the start screen in the place of the tool', async () => {
    const one = agent();
    const { openId } = await call(one, 'create_document');
    await waitFor(() => expect(at).toBe('/tools/bitsmixer'));
    // The page has to be drawn while the close waits for it
    const react = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    react.IS_REACT_ACT_ENVIRONMENT = false;
    const closed = await one.finish('close_document', { document: openId });
    react.IS_REACT_ACT_ENVIRONMENT = true;
    expect(closed).toMatchObject({ closed: true });
    expect(at).toBe('/');
    expect(useSheetStore.getState().nodes).toEqual([]);
  });

  it('waits for nobody who drags a wire for good', async () => {
    const one = agent();
    const { openId } = await call(one, 'create_document', { tool: 'words' });
    useCalculatorStore.setState({ connectionState: {} as never });
    const reply = await call(one, 'close_document', { document: openId });
    useCalculatorStore.setState({ connectionState: null });
    expect(reply.error?.key).toBe('mcp.app.busy');
  });
});
