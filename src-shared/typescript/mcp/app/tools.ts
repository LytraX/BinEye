/**
 * The tools of the open app's windows, which only BinEye's own server has: `list_open`, `open_app`,
 * `show`, `undo`; those of its documents as a whole are in document-tools.ts, and of the documents
 * used last in recent-tools.ts. What a window says is data: every text of it is bounded, and goes in
 * the reply's fields
 */
import { say } from '../../headless/texts';
import { VERSION } from '../../headless/version';
import type { JsonSchema } from '../arguments';
import { isObject } from '../protocol';
import { placeCalled } from '../nodes';
import { Room } from '../replies';
import { ToolRefusal, type McpTool, type ToolAnswer } from '../tool';
import { MCP_TOOLS } from '../tools';
import { documentTools, openFile } from './document-tools';
import {
  CALL_SECONDS,
  ERROR,
  silence,
  startWindow,
  START_SECONDS,
  toFront,
  windowGone,
} from './windows';
import { documentGone } from './live';
import { pictureTools } from './picture-tool';
import { recentTools } from './recent-tools';
import type { OpenDocument } from './messages';
import { bounded, documentsOf, ID_MOST } from './open';
import { latest, PAGE_SECONDS, refusal, type AppSession } from './session';

const OPEN = { type: 'object' } as const;

/** Whether every window said what it has: one that is busy or still opening may have the document */
const areSure = (answers: ReturnType<AppSession['ask']>): boolean =>
  answers.every(
    ({ outcome, result }) =>
      outcome === 'gone' ||
      (outcome === 'answered' && !(isObject(result) && result.opening === true))
  );

/** `only`: the id of the one document asked for; without it all, in short where not on screen */
function listed(
  session: AppSession,
  windows: readonly string[],
  only?: { id: string; called: string }
): Record<string, unknown> {
  const used = session.used(windows);
  const last = latest(used);
  const answers = session.ask({ type: 'list' }, windows, PAGE_SECONDS);
  const room = new Room({ version: 1 });
  const left = { documents: 0, sheets: 0 };
  const list: Record<string, unknown>[] = [];
  const given: { drawn: Record<string, unknown>; sheets: OpenDocument['sheets'] }[] = [];
  // The window used last first: what doesn't fit is of those used longer ago
  for (const answer of answers.sort(
    (a, b) => (used.get(b.window) ?? 0) - (used.get(a.window) ?? 0)
  )) {
    const why = silence(answer);
    if (answer.outcome === 'gone') continue;
    const at = used.get(answer.window);
    const documents: Record<string, unknown>[] = [];
    const window = {
      id: answer.window,
      ...(at === undefined ? {} : { used: new Date(at).toISOString() }),
      ...(answer.window === last ? { last: true } : {}),
      // Only where it isn't this server's: after an update, one of them may be the older
      ...(answer.app && answer.app !== VERSION ? { app: bounded(answer.app, ID_MOST) } : {}),
      ...(why === undefined ? { documents } : { text: why }),
      ...(isObject(answer.result) && answer.result.opening === true
        ? { text: say('mcp.app.opening') }
        : {}),
    };
    const open = documentsOf(answer.result).filter(({ id }) => !only || id === only.id);
    if (only && !open.length) continue;
    room.take(window);
    list.push(window);
    if (why !== undefined) continue;
    for (const { sheets, shown, ...own } of [
      ...open.filter(({ onScreen }) => onScreen),
      ...open.filter(({ onScreen }) => !onScreen),
    ]) {
      const front = sheets.find(({ id }) => id === shown);
      const drawn: Record<string, unknown> = {
        ...own,
        ...(front ? { shown: front } : {}),
        sheetCount: sheets.length,
      };
      const isWhole = own.onScreen || !!only;
      if (room.take(drawn)) {
        documents.push(drawn);
        if (isWhole) given.push({ drawn, sheets });
      } else left.documents++;
    }
  }
  if (only && !list.length) throw documentGone(only.called, areSure(answers));
  // Every document first, then the names of their sheets, as many as there is room for
  for (const { drawn, sheets } of given) {
    const fit = sheets.filter(sheet => room.take(sheet));
    drawn.sheets = fit;
    left.sheets += sheets.length - fit.length;
  }
  return {
    version: 1,
    windows: list,
    ...(left.documents || left.sheets ? { text: say('mcp.tools.list_open.more', left) } : {}),
  };
}

const listOpen = (session: AppSession): McpTool => ({
  name: 'list_open',
  title: 'mcp.tools.list_open.title',
  description: 'mcp.tools.list_open.description',
  readOnly: true,
  destructive: false,
  seconds: () => CALL_SECONDS,
  inputSchema: () => ({
    type: 'object',
    properties: { document: { type: 'string', description: say('mcp.tools.list_open.document') } },
    additionalProperties: false,
  }),
  outputSchema: () => ({
    type: 'object',
    properties: {
      version: { type: 'integer' },
      windows: { type: 'array', items: OPEN },
      text: { type: 'string' },
      error: ERROR,
    },
  }),
  call(args) {
    const called = typeof args.document === 'string' ? args.document : undefined;
    const only = called === undefined ? undefined : { id: session.live.idOf(called), called };
    const windows = bineyeHost.windows(0);
    if (!windows.length)
      return Promise.resolve({ value: { version: 1, windows: [], text: say('mcp.app.noWindow') } });
    session.enter(windows);
    return Promise.resolve({ value: listed(session, windows, only) });
  },
});

/** The most nodes shown at once */
const SHOWN_MOST = 200;

const FRONT = (): JsonSchema => ({
  type: 'object',
  properties: {
    version: { type: 'integer' },
    window: { type: 'string' },
    started: { type: 'boolean' },
    newWindow: { type: 'boolean' },
    front: { type: 'boolean' },
    text: { type: 'string' },
    error: ERROR,
  },
});

const openApp = (session: AppSession): McpTool => ({
  name: 'open_app',
  title: 'mcp.tools.open_app.title',
  description: 'mcp.tools.open_app.description',
  readOnly: false,
  destructive: false,
  seconds: () => CALL_SECONDS + START_SECONDS,
  inputSchema: () => ({
    type: 'object',
    properties: { document: { type: 'string', description: say('mcp.tools.open_app.document') } },
    additionalProperties: false,
  }),
  outputSchema: () => ({
    ...FRONT(),
    properties: {
      ...FRONT().properties,
      document: { type: 'string' },
      openId: { type: 'string' },
      revision: { type: 'string' },
    },
  }),
  call(args) {
    if (typeof args.document === 'string')
      return Promise.resolve({ value: openFile(session, args.document) });
    let windows = bineyeHost.windows(0);
    const started = !windows.length;
    if (started) {
      session.notRefused();
      windows = startWindow(session, false, []);
    }
    session.enter(windows);
    const window = session.last(windows);
    const front = toFront(session, window);
    return Promise.resolve({ value: { ...front, ...(started ? { started } : {}) } });
  },
});

/** The window a document's id is of: asked of each, so an id that stopped working finds none */
function windowOf(session: AppSession, document: string, windows: readonly string[]): string {
  const answers = session.ask({ type: 'list' }, windows, PAGE_SECONDS);
  const found = answers.find(({ result }) => documentsOf(result).some(({ id }) => id === document));
  if (found) return found.window;
  throw documentGone(document, areSure(answers));
}

const show = (session: AppSession): McpTool => ({
  name: 'show',
  title: 'mcp.tools.show.title',
  description: 'mcp.tools.show.description',
  readOnly: true,
  destructive: false,
  seconds: () => CALL_SECONDS,
  inputSchema: () => ({
    type: 'object',
    properties: {
      window: { type: 'string', description: say('mcp.tools.show.window') },
      document: { type: 'string', description: say('mcp.tools.show.document') },
      sheet: { type: 'string', description: say('mcp.tools.show.sheet') },
      nodes: {
        type: 'array',
        items: { type: 'string' },
        maxItems: SHOWN_MOST,
        description: say('mcp.tools.show.nodes'),
      },
      monitor: { type: 'boolean', description: say('mcp.tools.show.monitor') },
    },
    additionalProperties: false,
  }),
  outputSchema: FRONT,
  call(args): Promise<ToolAnswer> {
    if ((args.window === undefined) === (args.document === undefined))
      throw new ToolRefusal({ key: 'mcp.app.oneOf', text: say('mcp.app.oneOf') });
    const nodes = (args.nodes ?? []) as string[];
    const inDocument = args.sheet !== undefined || nodes.length > 0 || args.monitor === true;
    if (inDocument && args.document === undefined)
      throw new ToolRefusal({ key: 'mcp.app.showNeeds', text: say('mcp.app.showNeeds') });
    if (args.monitor === true && nodes.length !== 1) throw refusal('notMonitor');
    const windows = bineyeHost.windows(0);
    if (!windows.length) throw refusal('noWindow');
    session.enter(windows);
    if (inDocument) {
      const { live } = session;
      const id = live.idOf(String(args.document));
      const place = placeCalled(nodes, args.sheet, live.opened(id));
      // First: a window the user is busy in stays as it is
      live.show(id, place, args.monitor === true);
      return Promise.resolve({ value: toFront(session, live.windowOf(id)) });
    }
    const window =
      typeof args.document === 'string'
        ? windowOf(session, args.document, windows)
        : String(args.window);
    if (!windows.includes(window)) throw windowGone(window);
    return Promise.resolve({ value: toFront(session, window) });
  },
});

const undo = (session: AppSession): McpTool => ({
  name: 'undo',
  title: 'mcp.tools.undo.title',
  description: 'mcp.tools.undo.description',
  readOnly: false,
  destructive: false,
  seconds: () => CALL_SECONDS,
  inputSchema: () => ({
    type: 'object',
    properties: { document: { type: 'string', description: say('mcp.tools.undo.document') } },
    required: ['document'],
    additionalProperties: false,
  }),
  outputSchema: () => ({
    type: 'object',
    properties: {
      document: { type: 'string' },
      openId: { type: 'string' },
      undone: { type: 'string' },
      revision: { type: 'string' },
      error: ERROR,
    },
  }),
  call(args) {
    const openId = session.live.idOf(String(args.document));
    const { name, undone, revision } = session.live.undo(openId);
    return Promise.resolve({ value: { document: name, openId, undone, revision } });
  },
});

/** Every tool of the app's server: those that take files, as bineye-cli has them, and the app's */
export function appServerTools(session: AppSession): McpTool[] {
  const own = [
    listOpen(session),
    openApp(session),
    ...recentTools(session),
    show(session),
    ...pictureTools(session),
    ...documentTools(session),
    undo(session),
  ];
  return [...MCP_TOOLS.filter(({ name }) => !own.some(one => one.name === name)), ...own];
}
