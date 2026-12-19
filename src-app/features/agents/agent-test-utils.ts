/**
 * An agent's server and the page it works in, in one process: the server's own tools over the
 * stand-in host, whose one window is this page with its real stores. For tests
 */
import type { AgentsEvent, DesktopBindings } from '@shared/host/bindings';
import { installHost, type StandIn, type StandInLog } from '@shared/headless/test-host';
import { speakToAgents } from '@shared/headless/texts';
import { VERSION } from '@shared/headless/version';
import type { AppRequest } from '@shared/mcp/app/messages';
import { AppSession } from '@shared/mcp/app/session';
import { appServerTools } from '@shared/mcp/app/tools';
import { forgetDocuments, releaseDocuments } from '@shared/mcp/documents';
import { McpServer } from '@shared/mcp/server';
import { startAgentConnection } from './agent-connection';

export interface Reply {
  error?: { key: string; text: string };
  revision?: string;
  openId?: string;
  open?: string;
  windows?: { id: string; documents: { id: string; tool: string; [field: string]: unknown }[] }[];
  [field: string]: unknown;
}

interface Answered {
  result: unknown;
  files: string[];
}

const answers = new Map<number, Answered>();
let asked = 0;
/** The agent whose server runs: the host it talks to, and the documents kept, are the process's */
let running: typeof globalThis.bineyeHost | null = null;

/** The page's side: what the desktop host gives it */
export function connectPage(): void {
  const bindings: Partial<DesktopBindings> = {
    agentsReady: () => Promise.resolve({ success: true, agents: [], questions: [] }),
    agentsFiles: () => Promise.resolve({ success: true }),
    agentsStop: () => Promise.resolve({ success: true }),
    agentsAnswer: (id, text, files = []) => {
      const answer = { result: JSON.parse(text) as unknown, files };
      answers.set(id, answer);
      expected.get(id)?.(answer);
      return Promise.resolve({ success: true });
    },
  };
  Object.assign(window, bindings, { bineye: window.bineye ?? {} });
  startAgentConnection();
}

/** What the page answers at once; null while it waits */
export function askPage(request: AppRequest, session = 'test', name = 'Claude Code') {
  const id = ++asked;
  const event: AgentsEvent = { type: 'question', question: { id, session, name, request } };
  window.bineye?.agents?.(event);
  return answers.get(id) ?? null;
}

/** The number of the last question, and its answer once the page gave it */
export const lastAsked = () => asked;
export const answerTo = (id: number) => answers.get(id);

const expected = new Map<number, (answer: PageAnswer) => void>();
interface PageAnswer {
  result: unknown;
  files: string[];
}
/** The answer to the last question asked, once it comes */
const lastAnswer = () => new Promise<PageAnswer>(heard => expected.set(asked, heard));

export class TestAgent {
  readonly log: StandInLog;
  private readonly server: McpServer;
  private readonly sent: string[] = [];
  private calls = 0;
  private readonly host: typeof globalThis.bineyeHost;
  /** How long a change of this agent's waits for the user here, in milliseconds */
  wait = 0;
  /** Runs once, between this agent's reading of the document and its change reaching the page */
  between: (() => void) | null = null;
  /** Runs before each question to the page */
  beforeAsk: ((type: string) => void) | null = null;
  /** The page's answers to a call that is made again until it has them all (`finish`) */
  private heard: PageAnswer[] | null = null;
  private asks = 0;
  private awaited: Promise<PageAnswer> | null = null;

  /** `paths`: where the engine's files that the page names are */
  constructor(
    given: StandIn = {},
    private readonly paths: Record<string, string> = {},
    name = 'Claude Code'
  ) {
    speakToAgents('app');
    this.log = installHost({
      agents: { on: true, allowed: [name] },
      otherValues: new Uint8Array(0),
      windows: {
        w1: request => {
          if (request.type === 'about')
            return { outcome: 'answered', app: VERSION, result: { used: 1 } };
          if (request.type === 'front')
            return { outcome: 'answered', app: VERSION, result: { front: true } };
          if (request.type === 'apply') {
            const { between } = this;
            this.between = null;
            between?.();
          }
          this.beforeAsk?.(request.type);
          const asking = 'wait' in request ? { ...request, wait: this.wait } : request;
          const known = this.heard?.[this.asks++];
          const answer = known ?? askPage(asking as AppRequest, name, name);
          if (!answer) {
            if (this.heard) this.awaited ??= lastAnswer();
            return null;
          }
          if (!known) this.heard?.push(answer);
          const files = Object.fromEntries(
            answer.files.flatMap(id => (id in this.paths ? [[id, this.paths[id]]] : []))
          );
          return { outcome: 'answered', app: VERSION, result: answer.result, files };
        },
      },
      ...given,
    });
    this.host = globalThis.bineyeHost;
    const session = new AppSession();
    session.client(name);
    this.server = new McpServer(
      { send: text => this.sent.push(text) },
      { limit: () => undefined },
      appServerTools(session),
      { name: 'bineye', version: VERSION },
      () => '',
      session
    );
    forgetDocuments();
  }

  async call(tool: string, args: object = {}): Promise<Reply> {
    if (running !== this.host) {
      forgetDocuments();
      globalThis.bineyeHost = this.host;
      running = this.host;
    }
    this.sent.length = 0;
    await this.server.receive(
      JSON.stringify({
        ...{ jsonrpc: '2.0', id: ++this.calls, method: 'tools/call' },
        params: {
          name: tool,
          arguments: args,
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      })
    );
    releaseDocuments();
    const answer = JSON.parse(this.sent[0]) as {
      error?: { message: string };
      result: { structuredContent: Reply };
    };
    if (answer.error) throw new Error(answer.error.message);
    return answer.result.structuredContent;
  }

  /**
   * A call whose answers the page gives in its own time. The server waits for each without
   * letting anything else run, as no test can: the call is made again with the answers so far
   */
  async finish(tool: string, args: object = {}): Promise<Reply> {
    this.heard = [];
    try {
      for (;;) {
        this.asks = 0;
        this.awaited = null;
        const reply = await this.call(tool, args);
        const awaited = this.awaited as Promise<PageAnswer> | null;
        if (!awaited) return reply;
        this.heard.push(await awaited);
      }
    } finally {
      this.heard = null;
    }
  }

  /** The id of the document a tool has open */
  async idOf(tool: 'bitsmixer' | 'words'): Promise<string> {
    const { windows = [] } = await this.call('list_open');
    const found = windows.flatMap(one => one.documents).find(one => one.tool === tool);
    if (!found) throw new Error(`no ${tool} document is open`);
    return found.id;
  }
}

/** The window answers until it has answered `last`, and is closed after it */
export function closesAfter(last: string): void {
  const host = globalThis.bineyeHost;
  const askWindows = host.askWindows.bind(host);
  let closed = false;
  host.askWindows = (request, windows, ...rest) => {
    if (closed) return windows.map(window => ({ window, outcome: 'gone' }));
    const answers = askWindows(request, windows, ...rest);
    const { type } = JSON.parse(request) as { type: string };
    closed = type === last && answers[0].outcome === 'answered';
    return answers;
  };
}
