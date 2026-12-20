/** What an agent is told of the documents used last, and what it opens of them, in the page itself */
import '@testing-library/jest-dom';
import '@i18n';
import { TextDecoder, TextEncoder } from 'node:util';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { createEmptyDocument, serializeDocument } from '@shared/format/words';
import type { StandIn } from '@shared/headless/test-host';
import { DialogSystem } from '@shared/ui/dialog-system';
import { clearRecent, keepRecent, recentNoted } from '@features/recent/recent-documents';
import { adding, RECENT_KEY } from '@features/recent/recent-list';
import '@features/tools/words/open-document-source';
import { closeDocument, openDocument, useDocumentStore, useViewStateStore } from '@/words/stores';
import { listenForOpenRequests } from '@/bitsmixer/features/document/open';
import { fileSystem } from '@utils/filesystem';
import { markLoad } from '@utils/load-marks';
import { desktop } from '@utils/store/host-storage';
import { AgentNavigation } from './agent-navigation';
import { closesAfter, connectPage, TestAgent } from './agent-test-utils';

Object.assign(globalThis, { TextDecoder, TextEncoder });

jest.mock('@features/start-questions/nothing-asks', () => ({
  untilNothingAsks: () => Promise.resolve(),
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

const FOLDER = '/home/kestrel';
const at = (name: string) => `${FOLDER}/${name}`;
const gone = new Set<string>();
/** The system can't say whether these are there, or says nothing */
const away = new Map<string, 'unread' | 'silent'>();
let content: string | null = null;

const keep = (id: string, name: string, tool: 'words' | 'bitsmixer', used: number) =>
  desktop?.update(RECENT_KEY, adding(id, { path: at(name), tool, at: used }));

beforeAll(() => {
  markLoad('react-commit');
  markLoad('doc-restored');
  connectPage();
  void listenForOpenRequests();
});

const YESTERDAY = Date.now() - 86_400_000;
const EARLIER = YESTERDAY - 5000;
beforeEach(() => {
  gone.clear();
  away.clear();
  content = serializeDocument(createEmptyDocument());
  Object.assign(window, {
    lookForFile: (path: string) =>
      away.get(path) === 'silent'
        ? new Promise(() => undefined)
        : Promise.resolve(
            gone.has(path)
              ? { success: false, error: 'file-not-found' }
              : away.has(path)
                ? { success: false, error: 'file-read-failed' }
                : { success: true, path }
          ),
    readFile: (path: string) =>
      Promise.resolve(
        content === null
          ? { success: false, error: `can't read ${path}` }
          : { success: true, data: content }
      ),
  });
  keepRecent(true);
  closeDocument();
  render(
    <MemoryRouter initialEntries={['/']}>
      <AgentNavigation />
      <DialogSystem />
    </MemoryRouter>
  );
});
afterEach(async () => {
  closeDocument();
  await recentNoted();
  clearRecent();
});

const agent = (more: StandIn = {}) => new TestAgent(more);

/** A call, whose reply never says where a file is */
async function call(one: TestAgent, tool: string, args: object = {}) {
  const reply = await act(() => one.finish(tool, args));
  expect(JSON.stringify(reply)).not.toMatch(/kestrel|\/home/);
  return reply;
}

describe('list_recent', () => {
  it('gives each document by its name and when, the newest first', async () => {
    keep('one', 'sums.bineye', 'words', EARLIER);
    keep('two', 'keys.bitsmixer.bineye', 'bitsmixer', YESTERDAY);
    gone.add(at('keys.bitsmixer.bineye'));
    const one = agent();
    const { documents } = await call(one, 'list_recent');
    expect(documents).toEqual([
      {
        ...{ id: 'two', name: 'keys.bitsmixer.bineye', tool: 'bitsmixer', missing: true },
        used: new Date(YESTERDAY).toISOString(),
      },
      { id: 'one', name: 'sums.bineye', tool: 'words', used: new Date(EARLIER).toISOString() },
    ]);
    expect((await call(one, 'list_recent', { tool: 'words' })).documents).toHaveLength(1);
  });

  it('says which of them is open, with the id list_open gives', async () => {
    act(() => openDocument(createEmptyDocument(), { name: 'a.bineye', path: at('a.bineye') }));
    await recentNoted();
    const one = agent();
    const id = await act(() => one.idOf('words'));
    expect((await call(one, 'list_recent')).documents).toMatchObject([
      { name: 'a.bineye', open: id },
    ]);
  });

  it('looks up no file in the file system but one with an open document’s name', async () => {
    keep('b', 'b.bineye', 'words', EARLIER);
    act(() => openDocument(createEmptyDocument(), { name: 'a.bineye', path: at('a.bineye') }));
    await recentNoted();
    const one = agent();
    await call(one, 'list_recent');
    expect(one.log.realPaths).toBe(2);
  });

  it('tells an empty list, one with no document of the tool, and one turned off apart', async () => {
    const one = agent();
    expect((await call(one, 'list_recent')).text).toContain('is empty');
    keep('one', 'sums.bineye', 'words', YESTERDAY);
    expect((await call(one, 'list_recent', { tool: 'bitsmixer' })).text).toContain('no document');
    keepRecent(false);
    expect((await call(one, 'list_recent')).error?.key).toBe('mcp.app.recentOff');
    expect((await call(one, 'open_recent', { id: 'one' })).error?.key).toBe('mcp.app.recentOff');
  });

  it('needs BinEye open, and the user’s leave', async () => {
    const closed = agent({ windows: {} });
    expect((await call(closed, 'list_recent')).text).toContain('open_app');
    expect((await call(closed, 'open_recent', { id: 'x' })).error?.key).toBe('mcp.app.noWindow');
    const off = agent({ agents: { on: false, allowed: [] } });
    for (const [tool, args] of [['list_recent'], ['open_recent', { id: 'x' }]] as const)
      expect((await call(off, tool, args)).error?.key).toBe('mcp.app.off');
  });

  it('asks the user first where the agent wasn’t let in, and ends with Stop', async () => {
    keep('one', 'sums.bineye', 'words', YESTERDAY);
    const stranger = agent({ agents: { on: true, allowed: [] } });
    const asked = await act(() => stranger.call('list_recent'));
    expect(asked.error?.key).toBe('mcp.app.waiting');
    fireEvent.click(await screen.findByRole('button', { name: 'Don’t allow' }));
    for (const tool of ['list_recent', 'open_recent'])
      expect(
        (await call(stranger, tool, { ...(tool === 'open_recent' && { id: 'one' }) })).error?.key
      ).toBe('mcp.app.refused');
    const one = agent();
    one.beforeAsk = type => {
      if (type === 'recent') one.log.agentStopped = true;
    };
    expect((await call(one, 'list_recent')).error?.key).toBe('mcp.app.stopped');
    expect((await call(one, 'open_recent', { id: 'one' })).error?.key).toBe('mcp.app.stopped');
  });
});

describe('open_recent', () => {
  it('opens a file in no allowed folder, and brings it to the front after', async () => {
    keep('one', 'sums.bineye', 'words', YESTERDAY);
    const one = agent({ allowed: { read: [], write: [] } });
    const opened = await call(one, 'open_recent', { id: 'one' });
    expect(opened).toMatchObject({ window: 'w1', front: true, document: 'sums.bineye' });
    expect(opened.revision).toBeTruthy();
    expect(useViewStateStore.getState().file?.path).toBe(at('sums.bineye'));
    const opens = () => one.log.asked.filter(({ type }) => type === 'open').length;
    const before = opens();
    const again = await call(one, 'open_recent', { id: 'one' });
    expect(again).toMatchObject({ openId: opened.openId, front: true });
    expect(opens()).toBe(before);
  });

  it('goes on to another window when the one used last doesn’t answer', async () => {
    keep('one', 'sums.bineye', 'words', YESTERDAY);
    const one = agent();
    const host = globalThis.bineyeHost;
    const askWindows = host.askWindows.bind(host);
    host.windows = () => ['silent', 'w1'];
    host.askWindows = (request, windows, ...rest) =>
      windows.flatMap(window =>
        window === 'w1'
          ? askWindows(request, [window], ...rest)
          : [
              request.includes('"about"')
                ? { window, outcome: 'answered' as const, result: { used: 9 } }
                : { window, outcome: 'late' as const },
            ]
      );
    expect((await call(one, 'list_recent')).documents).toHaveLength(1);
    expect(await call(one, 'open_recent', { id: 'one' })).toMatchObject({ window: 'w1' });
  });

  it('asks the user before the agent saves over that file', async () => {
    keep('one', 'sums.bineye', 'words', YESTERDAY);
    const write = jest.spyOn(fileSystem, 'writeSaveFile');
    const one = agent();
    const { openId } = await call(one, 'open_recent', { id: 'one' });
    act(() => {
      const [id] = useDocumentStore.getState().sheetOrder;
      useDocumentStore.getState().renameSheet(id, 'Other');
    });
    const reply = await act(() => one.call('save_document', { document: openId }));
    expect(reply.error?.key).toBe('mcp.app.saveWaiting');
    fireEvent.click(await screen.findByRole('button', { name: 'Don’t save' }));
    expect(write).not.toHaveBeenCalled();
  });

  it('never takes the place of the user’s document', async () => {
    keep('one', 'sums.bineye', 'words', YESTERDAY);
    act(() =>
      openDocument(createEmptyDocument(), { name: 'mine.bineye', path: at('mine.bineye') })
    );
    const started: boolean[] = [];
    const one = agent({ startsApp: fresh => (started.push(fresh), false) });
    expect((await call(one, 'open_recent', { id: 'one' })).error?.key).toBe('mcp.app.notStarted');
    expect(started).toEqual([true]);
    expect(useViewStateStore.getState().file?.name).toBe('mine.bineye');
  });

  it('says of each that can’t be opened why, and never where it is', async () => {
    keep('one', 'sums.bineye', 'words', YESTERDAY);
    const one = agent();
    expect((await call(one, 'open_recent', { id: at('sums.bineye').slice(6, 9) })).error?.key).toBe(
      'mcp.app.recentGone'
    );
    content = null;
    const unread = await call(one, 'open_recent', { id: 'one' });
    expect(unread.error?.key).toBe('mcp.app.recentNotOpened');
    expect(unread.error?.text).toContain('sums.bineye');
    gone.add(at('sums.bineye'));
    const missing = await call(one, 'open_recent', { id: 'one' });
    expect(missing.error?.key).toBe('mcp.app.recentMissing');
    expect(useViewStateStore.getState().file).toBeNull();
  });

  it.each(['unread', 'silent'] as const)(
    'reads no file that wasn’t found (%s)',
    async how => {
      keep('one', 'sums.bineye', 'words', YESTERDAY);
      const one = agent();
      await call(one, 'open_recent', { id: 'one' });
      act(() => closeDocument());
      away.set(at('sums.bineye'), how);
      const read = jest.spyOn(window as never, 'readFile');
      const { error } = await call(one, 'open_recent', { id: 'one' });
      expect(error?.key).toBe('mcp.app.recentNotOpened');
      expect(read).not.toHaveBeenCalled();
      expect(useViewStateStore.getState().file).toBeNull();
    },
    10_000
  );

  it('never says it when the window goes or stands still on the way', async () => {
    keep('one', 'sums.bineye', 'words', YESTERDAY);
    for (const last of ['about', 'recent', 'list', 'open', 'document']) {
      const one = agent();
      closesAfter(last);
      await call(one, 'open_recent', { id: 'one' });
      act(() => closeDocument());
      await recentNoted();
    }
  });
});
