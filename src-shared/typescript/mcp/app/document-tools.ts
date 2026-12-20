/**
 * The tools of an open document as a whole: `create_document` without a path, `open_app` with a
 * document, `save_document` and `close_document`. A document comes into a window whose tool has
 * none, else into a window of its own: none of the user's is ever replaced
 */
import { openedFile } from '../../headless/commands/run-inputs';
import type { WindowAnswer } from '../../headless/host';
import { say } from '../../headless/texts';
import { baseName } from '../../utils/path';
import { startWrite } from '../document-writes';
import { isObject } from '../protocol';
import { ToolRefusal, type McpTool } from '../tool';
import { createDocumentTool } from '../tools/edits';
import { fullPath } from '../documents';
import { bounded, documentsOf, ID_MOST, NAME_MOST } from './open';
import type { AppRequest } from './messages';
import { WAIT_MS } from './live';
import {
  ANSWER_SECONDS,
  nobody,
  olderWindow,
  PAGE_SECONDS,
  refusal,
  type AppSession,
} from './session';
import { CALL_SECONDS, ERROR, startWindow, START_SECONDS, toFront } from './windows';

/** How long a page may take to have a document open, its tool loaded with it */
const OPEN_SECONDS = 30;
export const PLACE_SECONDS = CALL_SECONDS + START_SECONDS + OPEN_SECONDS;
/** The question, and a save of a large document */
const SAVE_CALL_SECONDS = ANSWER_SECONDS + 75;

interface Placed {
  id: string;
  window: string;
  name: string;
  revision: string;
  newWindow: boolean;
}

/** What a window says of a document that should come into it; null where it has no place for one */
function placedIn(answer: WindowAnswer): Pick<Placed, 'id' | 'name' | 'revision'> | null {
  const { outcome, result } = answer;
  if (outcome === 'gone') return null;
  // It may still open there, so no other window is asked for the same
  if (outcome !== 'answered') throw nobody([answer], 'openLate');
  const said = isObject(result) ? result : {};
  if (said.unknown === true) throw new ToolRefusal(olderWindow(answer));
  if (said.busy === true) throw refusal('busyWindow');
  if (typeof said.refused === 'string')
    throw new ToolRefusal({
      key: 'mcp.app.notOpenedFile',
      text: say('mcp.app.notOpenedFile', { why: bounded(said.refused, 1000) }),
    });
  if (typeof said.id !== 'string') return null;
  const [id, revision] = [bounded(said.id, ID_MOST), bounded(said.revision, ID_MOST * 2)];
  return { id, name: bounded(said.name, NAME_MOST), revision };
}

/** Puts a document into the first window that has a place for it, or into one of its own */
function place(session: AppSession, request: AppRequest): Placed {
  let windows = bineyeHost.windows(0);
  if (windows.length) session.enter(windows);
  else session.notRefused();
  const ask = (window: string, newWindow: boolean): Placed | null => {
    const placed = placedIn(session.ask(request, [window], OPEN_SECONDS)[0]);
    if (!placed) return null;
    return { ...placed, window, newWindow, ...session.live.added(placed.id, window, placed) };
  };
  for (const window of freeFirst(session, windows)) {
    const placed = ask(window, false);
    if (placed) return placed;
  }
  windows = startWindow(session, true, windows);
  session.enter(windows);
  for (const window of windows) {
    const placed = ask(window, true);
    if (placed) return placed;
  }
  throw refusal('notOpened');
}

/** Those that show no document first: a new one takes the user's eyes off none there */
function freeFirst(session: AppSession, windows: readonly string[]): string[] {
  const order = session.byUse(windows);
  const answers = session.ask({ type: 'list' }, order, PAGE_SECONDS);
  const shows = new Set(
    answers
      .filter(({ result }) => documentsOf(result).some(({ onScreen }) => onScreen))
      .map(({ window }) => window)
  );
  const there = answers.filter(({ outcome }) => outcome === 'answered').map(({ window }) => window);
  return [...there.filter(one => !shows.has(one)), ...there.filter(one => shows.has(one))];
}

/** `open_app` with a document: a file the agent may read, in front */
export function openFile(session: AppSession, given: string): Record<string, unknown> {
  const path = bineyeHost.absolutePath(fullPath(given));
  // The folders' guard, and what is there, before BinEye is asked or started
  bineyeHost.releaseFile(openedFile(path).file);
  return bineyeHost.openInApp(path)
    ? openToFront(session, session.live.idOf(path))
    : openPath(session, path);
}

/** What `open_app` says of a document that was open already, now in front */
export function openToFront(session: AppSession, id: string): Record<string, unknown> {
  const { name, revision } = session.live.copy(id);
  const window = session.live.windowOf(id);
  session.live.added(id, window, { name, revision });
  return { ...toFront(session, window), document: name, openId: id, revision };
}

/** Opens a file no window has open, in front. Whether the agent may is the caller's to know */
export function openPath(session: AppSession, path: string): Record<string, unknown> {
  const { id, window, name, revision, newWindow } = place(session, {
    ...{ type: 'open', path, wait: WAIT_MS },
  });
  return {
    ...toFront(session, window, true),
    ...(newWindow ? { newWindow } : {}),
    ...{ document: name, openId: id, revision },
  };
}

const createDocument = (session: AppSession): McpTool => ({
  ...createDocumentTool,
  description: 'mcp.app.tools.create_document.description',
  seconds: () => PLACE_SECONDS,
  inputSchema: () => ({
    type: 'object',
    properties: {
      ...createDocumentTool.inputSchema().properties,
      document: { type: 'string', description: say('mcp.app.tools.create_document.document') },
      tool: {
        type: 'string',
        enum: ['bitsmixer', 'words'],
        description: say('mcp.app.tools.create_document.tool'),
      },
    },
    additionalProperties: false,
  }),
  outputSchema: () => ({
    type: 'object',
    properties: {
      document: { type: 'string' },
      openId: { type: 'string' },
      window: { type: 'string' },
      newWindow: { type: 'boolean' },
      tool: { type: 'string' },
      revision: { type: 'string' },
      sheet: { type: 'string' },
      error: ERROR,
    },
  }),
  call(args, call) {
    if (args.document !== undefined) {
      if (args.tool !== undefined)
        throw new ToolRefusal({
          key: 'mcp.app.toolOrPath',
          text: say('mcp.app.toolOrPath'),
        });
      return createDocumentTool.call(args, call);
    }
    const tool = args.tool === 'words' ? 'words' : 'bitsmixer';
    const sheet = typeof args.sheet === 'string' ? args.sheet.trim() : '';
    const { id, window, name, revision, newWindow } = place(session, {
      ...{ type: 'create', tool, wait: WAIT_MS },
      ...(sheet ? { sheet } : {}),
    });
    return Promise.resolve({
      value: {
        ...{ document: name, openId: id, window },
        ...(newWindow ? { newWindow } : {}),
        ...{ tool, revision },
        ...(sheet ? { sheet } : {}),
      },
    });
  },
});

const ENDINGS = { bitsmixer: '.bitsmixer.bineye', words: '.bineye' } as const;

/** Refuses a path the document can't be saved into, before its window is asked */
function newFile(tool: keyof typeof ENDINGS, given: string): string {
  const path = bineyeHost.absolutePath(fullPath(given));
  const lower = path.toLowerCase();
  const fits =
    lower.endsWith(ENDINGS[tool]) && (tool === 'bitsmixer') === lower.endsWith(ENDINGS.bitsmixer);
  if (!fits)
    throw new ToolRefusal({
      key: 'mcp.tools.create_document.extension',
      text: say('mcp.tools.create_document.extension', { path }),
    });
  bineyeHost.dropOutput(startWrite(path, false));
  return path;
}

const saveDocument = (session: AppSession): McpTool => ({
  name: 'save_document',
  title: 'mcp.tools.save_document.title',
  description: 'mcp.tools.save_document.description',
  readOnly: false,
  destructive: true,
  seconds: () => SAVE_CALL_SECONDS,
  inputSchema: () => ({
    type: 'object',
    properties: {
      document: { type: 'string', description: say('mcp.tools.undo.document') },
      path: { type: 'string', description: say('mcp.tools.save_document.path') },
    },
    required: ['document'],
    additionalProperties: false,
  }),
  outputSchema: () => ({
    type: 'object',
    properties: {
      document: { type: 'string' },
      openId: { type: 'string' },
      file: { type: 'string' },
      revision: { type: 'string' },
      error: ERROR,
    },
  }),
  call(args) {
    const { live } = session;
    const openId = live.idOf(String(args.document));
    const path =
      typeof args.path === 'string' ? newFile(live.copy(openId).tool, args.path) : undefined;
    const { name, path: file, revision } = live.save(openId, path);
    return Promise.resolve({ value: { document: name, openId, file, revision } });
  },
});

const closeDocument = (session: AppSession): McpTool => ({
  name: 'close_document',
  title: 'mcp.tools.close_document.title',
  description: 'mcp.tools.close_document.description',
  readOnly: false,
  destructive: true,
  seconds: () => SAVE_CALL_SECONDS,
  inputSchema: () => ({
    type: 'object',
    properties: {
      document: { type: 'string', description: say('mcp.tools.undo.document') },
      changes: {
        type: 'string',
        enum: ['save', 'discard'],
        description: say('mcp.tools.close_document.changes'),
      },
    },
    required: ['document'],
    additionalProperties: false,
  }),
  outputSchema: () => ({
    type: 'object',
    properties: {
      document: { type: 'string' },
      closed: { type: 'boolean' },
      file: { type: 'string' },
      error: ERROR,
    },
  }),
  call(args) {
    const { live } = session;
    const id = live.idOf(String(args.document));
    const { name } = live.copy(id);
    const unsaved = () =>
      new ToolRefusal({ key: 'mcp.app.unsaved', text: say('mcp.app.unsaved', { document: name }) });
    let closed = live.close(id, args.changes === 'discard');
    if (closed) return Promise.resolve({ value: { document: name, closed } });
    if (args.changes !== 'save') throw unsaved();
    const { path } = live.save(id);
    try {
      closed = live.close(id, false);
      // The user changed it since the save
      if (!closed) throw unsaved();
    } catch (error) {
      if (!(error instanceof ToolRefusal)) throw error;
      const key = 'mcp.app.savedNotClosed';
      throw new ToolRefusal({ key, text: say(key, { file: path, why: error.error.text }) });
    }
    return Promise.resolve({ value: { document: baseName(path), closed, file: path } });
  },
});

export const documentTools = (session: AppSession): McpTool[] => [
  createDocument(session),
  saveDocument(session),
  closeDocument(session),
];
