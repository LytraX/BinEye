/**
 * The tools of the open app, which only BinEye's own server has: `list_open`, `open_app`, `show`.
 * What a window says is data: every text of it is bounded, and goes in the reply's fields
 */
import type { WindowAnswer } from '../../headless/host';
import { say } from '../../headless/texts';
import { VERSION } from '../../headless/version';
import type { JsonSchema } from '../arguments';
import { isObject } from '../protocol';
import { Room } from '../replies';
import { ToolRefusal, type McpTool, type ToolAnswer } from '../tool';
import type { FrontAnswer, OpenDocument } from './messages';
import {
  ANSWER_SECONDS,
  latest,
  nobody,
  otherVersion,
  PAGE_SECONDS,
  refusal,
  type AppSession,
} from './session';

/** How long BinEye may take from its start to its page */
const START_SECONDS = 30;
/** What a call may take beside the user's answer */
const WORK_SECONDS = 35;
const CALL_SECONDS = ANSWER_SECONDS + WORK_SECONDS;

/** The most characters of a name a window gives, and of an id */
const NAME_MOST = 200;
const ID_MOST = 64;

const OPEN = { type: 'object' } as const;

const ERROR: JsonSchema = {
  type: 'object',
  properties: { key: { type: 'string' }, text: { type: 'string' } },
};

const nothing = (): JsonSchema => ({ type: 'object', properties: {}, additionalProperties: false });

const bounded = (value: unknown, most: number): string =>
  typeof value === 'string'
    ? Array.from(value.slice(0, 2 * most))
        .slice(0, most)
        .join('')
    : '';

/** The documents a window's page gave, as far as they are what the messages say */
function documentsOf(result: unknown): OpenDocument[] {
  const given = isObject(result) && Array.isArray(result.documents) ? result.documents : [];
  return given.filter(isObject).map(one => ({
    id: bounded(one.id, ID_MOST),
    name: bounded(one.name, NAME_MOST),
    tool: one.tool === 'words' ? 'words' : 'bitsmixer',
    onScreen: one.onScreen === true,
    sheets: (Array.isArray(one.sheets) ? one.sheets : []).filter(isObject).map(sheet => ({
      id: bounded(sheet.id, ID_MOST),
      name: bounded(sheet.name, NAME_MOST),
    })),
    ...(typeof one.shown === 'string' ? { shown: bounded(one.shown, ID_MOST) } : {}),
    unsaved: one.unsaved === true,
  }));
}

/** Why a window has nothing to say; undefined for one that answered, or closed meanwhile */
function silence(answer: WindowAnswer): string | undefined {
  switch (answer.outcome) {
    case 'version':
      return otherVersion(answer)?.text;
    case 'closed':
      return say('mcp.app.off');
    case 'late':
      return say('mcp.app.late');
    default:
      return undefined;
  }
}

function listed(session: AppSession, windows: readonly string[]): Record<string, unknown> {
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
    room.take(window);
    list.push(window);
    if (why !== undefined) continue;
    const open = documentsOf(answer.result);
    for (const { sheets, shown, ...own } of [
      ...open.filter(({ onScreen }) => onScreen),
      ...open.filter(({ onScreen }) => !onScreen),
    ]) {
      const front = sheets.find(({ id }) => id === shown);
      const drawn: Record<string, unknown> = {
        ...own,
        ...(front ? { shown: front } : {}),
        sheetCount: sheets.length,
        sheets: [],
      };
      if (room.take(drawn)) {
        documents.push(drawn);
        given.push({ drawn, sheets });
      } else left.documents++;
    }
  }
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
  inputSchema: nothing,
  outputSchema: () => ({
    type: 'object',
    properties: {
      version: { type: 'integer' },
      windows: { type: 'array', items: OPEN },
      text: { type: 'string' },
      error: ERROR,
    },
  }),
  call() {
    const windows = bineyeHost.windows(0);
    if (!windows.length)
      return Promise.resolve({ value: { version: 1, windows: [], text: say('mcp.app.noWindow') } });
    session.enter(windows);
    return Promise.resolve({ value: listed(session, windows) });
  },
});

const windowGone = (window: string): ToolRefusal =>
  new ToolRefusal({
    key: 'mcp.app.windowGone',
    text: say('mcp.app.windowGone', { window: bounded(window, ID_MOST) }),
  });

/** Brings a window to the front, and gives what is really in front after */
function toFront(session: AppSession, window: string): Record<string, unknown> {
  const [answer] = session.ask({ type: 'front' }, [window], PAGE_SECONDS, true);
  if (answer.outcome === 'gone') throw windowGone(window);
  const why = silence(answer);
  if (why !== undefined) return { version: 1, window, front: false, text: why };
  const front = (answer.result as Partial<FrontAnswer> | null | undefined)?.front === true;
  const { platform } = bineyeHost;
  return {
    version: 1,
    window,
    front,
    ...(front ? {} : { text: say(`mcp.tools.show.notFront.${platform}`) }),
  };
}

const FRONT = (): JsonSchema => ({
  type: 'object',
  properties: {
    version: { type: 'integer' },
    window: { type: 'string' },
    started: { type: 'boolean' },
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
  inputSchema: nothing,
  outputSchema: FRONT,
  call() {
    let windows = bineyeHost.windows(0);
    const started = !windows.length;
    if (started) {
      session.notRefused();
      const until = Date.now() + START_SECONDS * 1000;
      if (!bineyeHost.startApp()) throw refusal('notStarted');
      windows = bineyeHost.windows(START_SECONDS);
      // Its page answers once it has loaded, and shows the question only then. Both waits are of
      // one time, so that the call's own leaves room for the user's answer
      const left = Math.max(1, (until - Date.now()) / 1000);
      const answers = session.ask({ type: 'list' }, windows, left);
      if (!answers.some(({ outcome }) => outcome === 'answered'))
        throw nobody(answers, 'notOpened');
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
  const sure = answers.every(({ outcome }) => outcome === 'answered' || outcome === 'gone');
  const key = sure ? 'mcp.app.documentGone' : 'mcp.app.documentUnsure';
  throw new ToolRefusal({ key, text: say(key, { document: bounded(document, ID_MOST) }) });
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
    },
    additionalProperties: false,
  }),
  outputSchema: FRONT,
  call(args): Promise<ToolAnswer> {
    if ((args.window === undefined) === (args.document === undefined))
      throw new ToolRefusal({ key: 'mcp.app.oneOf', text: say('mcp.app.oneOf') });
    const windows = bineyeHost.windows(0);
    if (!windows.length) throw refusal('noWindow');
    session.enter(windows);
    const window =
      typeof args.document === 'string'
        ? windowOf(session, args.document, windows)
        : String(args.window);
    if (!windows.includes(window)) throw windowGone(window);
    return Promise.resolve({ value: toFront(session, window) });
  },
});

export const appTools = (session: AppSession): McpTool[] => [
  listOpen(session),
  openApp(session),
  show(session),
];
