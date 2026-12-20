/**
 * The documents the user opened or saved last: `list_recent` and `open_recent`. Where a file is
 * stays here: no reply and no refusal has its path or its folder's name
 */
import { fileKey } from '../../headless/commands/run-writes';
import type { WindowAnswer } from '../../headless/host';
import { say } from '../../headless/texts';
import { baseName } from '../../utils/path';
import { isObject } from '../protocol';
import { ToolRefusal, type McpTool } from '../tool';
import { openPath, openToFront, PLACE_SECONDS } from './document-tools';
import type { OpenDocument, RecentAnswer } from './messages';
import { bounded, documentsOf, ID_MOST, NAME_MOST, PATH_MOST } from './open';
import { nobody, olderWindow, PAGE_SECONDS, refusal, type AppSession } from './session';
import { CALL_SECONDS, ERROR } from './windows';

const MOST = 20;
/** The last moment a date can be, in milliseconds */
const TIME_MOST = 8.64e15;

type Recent = RecentAnswer['documents'][number] & { name: string };

/** The list as any window has it, the one used last asked first: one file holds it for them all */
function recentIn(session: AppSession, windows: readonly string[], id?: string): Recent[] {
  const request = { type: 'recent' as const, ...(id === undefined ? {} : { id }) };
  const silent: WindowAnswer[] = [];
  let answer: WindowAnswer | undefined;
  for (const window of session.byUse(windows)) {
    const [given] = session.ask(request, [window], PAGE_SECONDS);
    if (given.outcome === 'answered') {
      answer = given;
      break;
    }
    silent.push(given);
  }
  if (!answer) throw nobody(silent, 'noAnswer');
  const given = isObject(answer.result) ? answer.result : {};
  if (given.unknown === true) throw new ToolRefusal(olderWindow(answer));
  if (given.keep !== true) throw refusal('recentOff');
  const documents = Array.isArray(given.documents) ? given.documents.filter(isObject) : [];
  return documents.slice(0, MOST).map(one => {
    const path = bounded(one.path, PATH_MOST);
    const file = bounded(one.file, PATH_MOST);
    const at = typeof one.at === 'number' && Math.abs(one.at) <= TIME_MOST ? one.at : 0;
    return {
      id: bounded(one.id, ID_MOST),
      name: bounded(baseName(path), NAME_MOST),
      tool: one.tool === 'words' ? 'words' : 'bitsmixer',
      ...{ path, at },
      ...(file ? { file } : {}),
      ...(one.missing === true ? { missing: true } : {}),
      ...(one.unread === true ? { unread: true } : {}),
    };
  });
}

/**
 * Gives the id a document is open as, if it is. Only a file with the name of an open one is looked
 * up in the file system: each on a share that is asleep would take many seconds
 */
function openFinder(session: AppSession, windows: readonly string[]) {
  const answers = session.ask({ type: 'list', paths: true }, windows, PAGE_SECONDS);
  const open = answers
    .flatMap(({ result }) => documentsOf(result))
    .flatMap(({ id, path }) => (path ? [{ id, path, name: nameKey(path) }] : []));
  return ({ path, file }: Recent): string | undefined => {
    const names = [path, ...(file ? [file] : [])].map(nameKey);
    const alike = open.filter(({ name }) => names.includes(name));
    if (!alike.length) return undefined;
    const key = fileKey(path);
    return alike.find(one => fileKey(one.path) === key)?.id;
  };
}

const nameKey = (path: string) => baseName(path).toLowerCase();

const listRecent = (session: AppSession): McpTool => ({
  name: 'list_recent',
  title: 'mcp.tools.list_recent.title',
  description: 'mcp.tools.list_recent.description',
  readOnly: true,
  destructive: false,
  seconds: () => CALL_SECONDS,
  inputSchema: () => ({
    type: 'object',
    properties: {
      tool: {
        type: 'string',
        enum: ['bitsmixer', 'words'],
        description: say('mcp.tools.list_recent.tool'),
      },
    },
    additionalProperties: false,
  }),
  outputSchema: () => ({
    type: 'object',
    properties: {
      version: { type: 'integer' },
      documents: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            tool: { type: 'string' },
            used: { type: 'string' },
            missing: { type: 'boolean' },
            open: { type: 'string' },
          },
        },
      },
      text: { type: 'string' },
      error: ERROR,
    },
  }),
  call(args) {
    const tool = args.tool as OpenDocument['tool'] | undefined;
    const windows = bineyeHost.windows(0);
    if (!windows.length)
      return Promise.resolve({
        value: { version: 1, documents: [], text: say('mcp.app.noWindow') },
      });
    session.enter(windows);
    const all = recentIn(session, windows);
    const asked = all.filter(one => !tool || one.tool === tool);
    const openId = asked.length ? openFinder(session, windows) : () => undefined;
    const documents = asked.map(one => {
      const { id, name, tool: of, at, missing } = one;
      const open = openId(one);
      return {
        ...{ id, name, tool: of, used: new Date(at).toISOString() },
        ...(missing ? { missing } : {}),
        ...(open === undefined ? {} : { open }),
      };
    });
    const none = all.length ? say('mcp.tools.list_recent.none') : say('mcp.app.recentEmpty');
    return Promise.resolve({
      value: { version: 1, documents, ...(documents.length ? {} : { text: none }) },
    });
  },
});

const openRecent = (session: AppSession): McpTool => ({
  name: 'open_recent',
  title: 'mcp.tools.open_recent.title',
  description: 'mcp.tools.open_recent.description',
  readOnly: false,
  destructive: false,
  seconds: () => PLACE_SECONDS,
  inputSchema: () => ({
    type: 'object',
    properties: { id: { type: 'string', description: say('mcp.tools.open_recent.id') } },
    required: ['id'],
    additionalProperties: false,
  }),
  outputSchema: () => ({
    type: 'object',
    properties: {
      version: { type: 'integer' },
      window: { type: 'string' },
      newWindow: { type: 'boolean' },
      front: { type: 'boolean' },
      document: { type: 'string' },
      openId: { type: 'string' },
      revision: { type: 'string' },
      text: { type: 'string' },
      error: ERROR,
    },
  }),
  call(args) {
    const id = String(args.id);
    const windows = bineyeHost.windows(0);
    if (!windows.length) throw refusal('noWindow');
    session.enter(windows);
    const found = recentIn(session, windows, id).find(one => one.id === id);
    if (!found) throw named('recentGone', { id: bounded(id, ID_MOST) });
    const { path, name: document } = found;
    const openId = openFinder(session, windows)(found);
    if (openId !== undefined) return Promise.resolve({ value: openToFront(session, openId) });
    if (found.missing) throw named('recentMissing', { document });
    if (found.unread) throw named('recentNotOpened', { document });
    try {
      return Promise.resolve({ value: openPath(session, path) });
    } catch (error) {
      // The app's own words of why may have the path in them
      if (error instanceof ToolRefusal && error.error.key === 'mcp.app.notOpenedFile')
        throw named('recentNotOpened', { document });
      throw error;
    }
  },
});

function named(
  why: 'recentGone' | 'recentMissing' | 'recentNotOpened',
  given: Record<string, string>
): ToolRefusal {
  const key = `mcp.app.${why}` as const;
  return new ToolRefusal({ key, text: say(key, given) });
}

export const recentTools = (session: AppSession): McpTool[] => [
  listRecent(session),
  openRecent(session),
];
