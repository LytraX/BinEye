/**
 * The MCP server: JSON-RPC messages in, answers out, one call at a time. A client is served in the
 * generation it speaks, by what it sends: `initialize` begins the older one, for the rest of the
 * process; a request that carries its version in `_meta` is served by the current revision, on its
 * own. Messages that come while a call is under way are heard at once (`heard`): a cancel stops
 * the call, a ping is answered, anything else waits its turn.
 */
import { Refusal, UsageError } from '../headless/commands/usage-error';
import { say } from '../headless/texts';
import { takeChanged, takeWritten } from '../headless/written';
import { argumentProblem } from './arguments';
import type { CalledDocument } from './called';
import { calledFile } from './called-file';
import {
  answer,
  ERRORS,
  failure,
  isObject,
  isRequestId,
  LEGACY_VERSIONS,
  line,
  META,
  MODERN_VERSION,
  SUPPORTED_VERSIONS,
  type JsonObject,
  type RequestId,
} from './protocol';
import { writtenBefore } from './revision';
import {
  CallEnded,
  ToolRefusal,
  type McpTool,
  type ToolAnswer,
  type ToolContent,
  type ToolError,
} from './tool';
import type { McpClock, McpTransport } from './transport';

/** How long a call may take when its tool says nothing else */
export const DEFAULT_SECONDS = 60;

const OUT_OF_TIME = 'mcp.errors.outOfTime';

/** How long a client may keep the server's description and its tools: they change with BinEye */
const KEEP_MS = 60 * 60 * 1000;

export interface ServerInfo {
  name: string;
  version: string;
}

/** What a server needs of who uses it; without one, it serves whoever started it */
export interface ServerSession {
  /** The client said its name, as it is in its `clientInfo` */
  client(name: string): void;
  /** Why a tool can't be called now, or null; asked at each call */
  refusal(tool: string): ToolError | null;
  /** Why the call under way was stopped, when its time didn't end it */
  stopped(): ToolError | null;
  /** The document open in the app that an argument names; null for one that is read as a file */
  document(given: string, toChange?: boolean): CalledDocument | null;
}

/** The call under way */
interface Under {
  id: RequestId;
  seconds: number;
  modern: boolean;
  /** The client cancelled it: nothing more is sent for it */
  cancelled: boolean;
  releases: (() => void)[];
}

/** An error result's structured content: the key and the sentence, as the CLI's JSON has them */
function errorResult(error: ToolError, modern: boolean): JsonObject {
  return {
    ...(modern ? { resultType: 'complete' } : {}),
    content: [{ type: 'text', text: error.text }],
    structuredContent: { error },
    isError: true,
  };
}

function valueResult(
  value: Record<string, unknown>,
  content: readonly ToolContent[],
  modern: boolean
): JsonObject {
  return {
    ...(modern ? { resultType: 'complete' } : {}),
    // A client that reads only text gets the same JSON
    content: [{ type: 'text', text: JSON.stringify(value) }, ...content],
    structuredContent: value,
  };
}

/** What a tool threw, as its call's error; null for a fault of our own */
function refusalOf(thrown: unknown): ToolError | null {
  if (thrown instanceof ToolRefusal) return thrown.error;
  if (thrown instanceof UsageError)
    return {
      key: thrown.key,
      // The candidates a sentence lists come under it, as the command line prints them
      text: [thrown.message, ...thrown.lines.map(one => one.trim())].join('\n'),
    };
  if (thrown instanceof Refusal) return { key: thrown.key, text: thrown.message };
  return null;
}

/** An error nobody expected: never an empty message, which tells the agent nothing */
const internalText = (thrown: unknown): string =>
  (thrown instanceof Error ? thrown.message || thrown.name : String(thrown)) ||
  say('mcp.protocol.internal');

export class McpServer {
  /** The version an `initialize` agreed on: the older generation, for the rest of the process */
  private legacy: string | null = null;
  private under: Under | null = null;
  /** Requests put off while a call was under way, and those of them cancelled before their turn */
  private readonly waiting = new Set<RequestId>();
  private readonly dropped = new Set<RequestId>();

  constructor(
    private readonly transport: McpTransport,
    private readonly clock: McpClock,
    private readonly tools: readonly McpTool[],
    private readonly info: ServerInfo,
    /** What every client reads first */
    private readonly instructions: () => string,
    private readonly session?: ServerSession
  ) {}

  private heardName(info: unknown): void {
    if (isObject(info) && typeof info.name === 'string') this.session?.client(info.name);
  }

  private send(message: JsonObject): void {
    this.transport.send(line(message));
  }

  /** Deals with one message, once the call before it has ended */
  async receive(text: string): Promise<void> {
    let message: unknown;
    try {
      message = JSON.parse(text);
    } catch {
      this.send(failure(null, ERRORS.parse, say('mcp.protocol.parse')));
      return;
    }
    if (!isObject(message) || message.jsonrpc !== '2.0') {
      const id = isObject(message) && isRequestId(message.id) ? message.id : null;
      this.send(failure(id, ERRORS.invalidRequest, say('mcp.protocol.invalid')));
      return;
    }
    const { id, method, params } = message;
    // A response: the server asks nothing of a client, so it answers nothing
    if (typeof method !== 'string') {
      if (!('result' in message) && !('error' in message))
        this.send(
          failure(isRequestId(id) ? id : null, ERRORS.invalidRequest, say('mcp.protocol.invalid'))
        );
      return;
    }
    if (!('id' in message)) return;
    if (!isRequestId(id)) {
      this.send(failure(null, ERRORS.invalidRequest, say('mcp.protocol.invalid')));
      return;
    }
    this.waiting.delete(id);
    // Cancelled while it waited: never run, never answered
    if (this.dropped.delete(id)) return;
    if (params !== undefined && !isObject(params)) {
      this.send(failure(id, ERRORS.invalidParams, say('mcp.protocol.params')));
      return;
    }
    await this.request(id, method, params ?? {});
  }

  /**
   * A message that came while a call is under way: `stop` when it cancels that call, `later` for
   * one that waits its turn, `done` for one dealt with
   */
  heard(text: string): 'stop' | 'later' | 'done' {
    let message: unknown;
    try {
      message = JSON.parse(text);
    } catch {
      return 'later';
    }
    if (!isObject(message) || typeof message.method !== 'string') return 'later';
    const params = isObject(message.params) ? message.params : {};
    if (message.method === 'notifications/cancelled') {
      const { requestId } = params;
      if (this.under && requestId === this.under.id) {
        this.under.cancelled = true;
        return 'stop';
      }
      if (isRequestId(requestId) && this.waiting.has(requestId)) this.dropped.add(requestId);
      return 'done';
    }
    // The older generation's ping is answered promptly, whatever is under way
    if (message.method === 'ping' && isRequestId(message.id)) {
      this.send(answer(message.id, {}));
      return 'done';
    }
    if (isRequestId(message.id)) this.waiting.add(message.id);
    return 'later';
  }

  /**
   * The call under way was stopped while the script computed, past its own code's end: it's
   * answered here, and what it opened let go
   */
  stopped(): void {
    const under = this.under;
    if (!under) return;
    this.end(under);
    if (!under.cancelled)
      this.send(
        answer(
          under.id,
          errorResult(
            this.ended(this.session?.stopped() ?? this.outOfTime(under.seconds)),
            under.modern
          )
        )
      );
  }

  /** Why a call was ended, with what it had written by then; after `end` */
  private ended(why: ToolError): ToolError {
    const written = writtenBefore();
    if (!written) return why;
    const { text, revision } = written;
    return {
      ...why,
      ...(revision ? { values: { ...why.values, revision } } : {}),
      text: `${why.text} ${text}`,
    };
  }

  /** The sentence of a call that ran out of time */
  private outOfTime(seconds: number): ToolError {
    return {
      key: OUT_OF_TIME,
      values: { seconds: String(seconds) },
      text: say('mcp.errors.outOfTime', { count: seconds }),
    };
  }

  private end(under: Under): void {
    for (const release of under.releases.splice(0)) release();
    this.clock.limit(null);
    if (this.under === under) this.under = null;
  }

  private async request(id: RequestId, method: string, params: JsonObject): Promise<void> {
    if (method === 'initialize') return this.initialize(id, params);
    const meta = isObject(params._meta) ? params._meta : {};
    const version = meta[`${META}protocolVersion`];
    // The older generation's, even before initialize; the newer one has none
    if (method === 'ping' && version === undefined) return this.send(answer(id, {}));
    let modern: boolean;
    if (version !== undefined) {
      if (version !== MODERN_VERSION) {
        this.send(
          failure(id, ERRORS.unsupportedVersion, say('mcp.protocol.version'), {
            // The older versions are spoken only after initialize, never named in _meta
            supported: [MODERN_VERSION],
            requested: version,
          })
        );
        return;
      }
      if (!isObject(meta[`${META}clientCapabilities`])) {
        this.send(failure(id, ERRORS.invalidParams, say('mcp.protocol.capabilities')));
        return;
      }
      modern = true;
      this.heardName(meta[`${META}clientInfo`]);
    } else if (this.legacy !== null) modern = false;
    else {
      this.send(
        failure(id, ERRORS.invalidParams, say('mcp.protocol.noVersion'), {
          supported: SUPPORTED_VERSIONS,
        })
      );
      return;
    }
    switch (method) {
      case 'server/discover':
        return this.send(answer(id, this.discovery()));
      case 'tools/list':
        return this.send(answer(id, this.toolList(modern)));
      case 'tools/call':
        return this.call(id, params, modern);
      default:
        this.send(failure(id, ERRORS.methodNotFound, say('mcp.protocol.method', { method })));
    }
  }

  private initialize(id: RequestId, params: JsonObject): void {
    // The lifecycle has one initialization, the first thing a connection does
    if (this.legacy !== null) {
      this.send(failure(id, ERRORS.invalidRequest, say('mcp.protocol.initializedAlready')));
      return;
    }
    const asked = params.protocolVersion;
    if (typeof asked !== 'string') {
      this.send(failure(id, ERRORS.invalidParams, say('mcp.protocol.initialize')));
      return;
    }
    // The client's own when we speak it, else our latest of the generation
    const agreed = (LEGACY_VERSIONS as readonly string[]).includes(asked)
      ? asked
      : LEGACY_VERSIONS[0];
    this.legacy = agreed;
    this.heardName(params.clientInfo);
    this.send(
      answer(id, {
        protocolVersion: agreed,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { ...this.info, title: say('cli.product') },
        instructions: this.instructions(),
      })
    );
  }

  private discovery(): JsonObject {
    return {
      resultType: 'complete',
      supportedVersions: [MODERN_VERSION],
      capabilities: { tools: {} },
      instructions: this.instructions(),
      ttlMs: KEEP_MS,
      cacheScope: 'public',
      _meta: { [`${META}serverInfo`]: { ...this.info, title: say('cli.product') } },
    };
  }

  private toolList(modern: boolean): JsonObject {
    const tools = this.tools.map(tool => ({
      name: tool.name,
      title: say(tool.title),
      description: say(tool.description),
      inputSchema: tool.inputSchema(),
      outputSchema: tool.outputSchema(),
      annotations: {
        title: say(tool.title),
        readOnlyHint: tool.readOnly,
        destructiveHint: tool.destructive,
        idempotentHint: tool.readOnly,
        // Nothing goes over a network: only the files of this machine that the user allowed
        openWorldHint: false,
      },
    }));
    return modern
      ? { resultType: 'complete', tools, ttlMs: KEEP_MS, cacheScope: 'public' }
      : { tools };
  }

  private async call(id: RequestId, params: JsonObject, modern: boolean): Promise<void> {
    const { name, arguments: given = {} } = params;
    const tool = this.tools.find(one => one.name === name);
    if (!tool) {
      this.send(
        failure(id, ERRORS.invalidParams, say('mcp.protocol.unknownTool', { name: String(name) }))
      );
      return;
    }
    if (!isObject(given)) {
      this.send(failure(id, ERRORS.invalidParams, say('mcp.protocol.arguments')));
      return;
    }
    const unwelcome = this.session?.refusal(tool.name);
    if (unwelcome) {
      this.send(answer(id, errorResult(unwelcome, modern)));
      return;
    }
    const problem = argumentProblem(tool.inputSchema(), given);
    if (problem !== null) {
      this.send(answer(id, errorResult({ key: 'mcp.arguments', text: problem }, modern)));
      return;
    }
    const seconds = tool.seconds?.(given) ?? DEFAULT_SECONDS;
    const under: Under = { id, seconds, modern, cancelled: false, releases: [] };
    this.under = under;
    takeWritten();
    takeChanged();
    this.clock.limit(seconds);
    let given_: ToolAnswer;
    try {
      given_ = await tool.call(given, {
        onEnd: release => under.releases.push(release),
        document: (called, toChange = false) =>
          this.session?.document(called, toChange) ?? calledFile(called),
      });
    } catch (thrown) {
      const stopped = this.session?.stopped();
      const refused =
        !stopped && thrown instanceof CallEnded ? this.outOfTime(seconds) : refusalOf(thrown);
      if (!stopped && !refused) {
        this.end(under);
        if (!under.cancelled)
          this.send(
            failure(id, ERRORS.internal, internalText(thrown))
          );
        return;
      }
      // The stop is said below, whatever it made the call throw
      given_ = { error: refused ?? this.outOfTime(seconds) };
    }
    this.end(under);
    if (under.cancelled) return;
    // What a stopped call gives is of waits that were cut short
    const stopped = this.session?.stopped();
    if (stopped) given_ = { error: this.ended(stopped) };
    else if ('error' in given_ && given_.error.key === OUT_OF_TIME)
      given_ = { error: this.ended(given_.error) };
    this.send(
      answer(
        id,
        'error' in given_
          ? errorResult(given_.error, modern)
          : valueResult(given_.value, given_.content ?? [], modern)
      )
    );
  }
}
