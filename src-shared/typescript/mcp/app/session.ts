/**
 * The user's leave for an agent to use the open app (docs/en/architecture/MCP.md, "In the app"):
 * the switch of Settings, Agents, read at each call; the question BinEye asks once; and *Stop*.
 * One server process is one session
 */
import type { WindowAnswer } from '../../headless/host';
import { say } from '../../headless/texts';
import type { ServerSession } from '../server';
import { ToolRefusal, type ToolError } from '../tool';
import type { AboutAnswer, AppRequest, PermitAnswer } from './messages';

/** The tools that need nothing of the user's: what BinEye has, and its guides */
const FREE: ReadonlySet<string> = new Set(['find_ops', 'describe_op', 'read_guide']);

/**
 * How long a call waits for the user's answer, in seconds. Under a minute: a client may give up on
 * a call after one, and would miss the sentence that says what it waits for
 */
export const ANSWER_SECONDS = 55;
/** How long a window may take to say what it knows itself, and to answer from its page */
const ABOUT_SECONDS = 3;
export const PAGE_SECONDS = 10;
/** The most bytes of a client's name that the windows take (window.h's kMostName) */
const NAME_MOST = 120;

type Why =
  | 'off'
  | 'stopped'
  | 'refused'
  | 'waiting'
  | 'later'
  | 'noWindow'
  | 'noAnswer'
  | 'notStarted'
  | 'notOpened';

export const refusal = (why: Why): ToolRefusal =>
  new ToolRefusal({ key: `mcp.app.${why}`, text: say(`mcp.app.${why}`) });

/** A client's own words on one line, with no character that isn't seen */
function nameOf(given: string): string {
  const kept: string[] = [];
  let bytes = 0;
  for (const character of given.replace(/[\p{C}\p{Z}]+/gu, ' ').trim()) {
    bytes += bineyeHost.encodeUtf8(character).byteLength;
    if (bytes > NAME_MOST) break;
    kept.push(character);
  }
  return kept.join('').trim();
}

export class AppSession implements ServerSession {
  private name = '';
  /** *Allow once*, for the whole session; *Always allow*, until the settings have the name */
  private allowed: 'once' | 'always' | null = null;
  private refused = false;
  /** The window that shows the question, while it waits for the user */
  private asked: string | null = null;

  client(name: string): void {
    const own = nameOf(name);
    // The first stays: what the user allowed was asked for under it
    if (this.name || !own) return;
    this.name = own;
    bineyeHost.nameAgent(own);
  }

  refusal(tool: string): ToolError | null {
    const stopped = this.stopped();
    if (stopped) return stopped;
    if (FREE.has(tool) || bineyeHost.agentSettings().on) return null;
    return refusal('off').error;
  }

  stopped(): ToolError | null {
    return bineyeHost.agentStopped() ? refusal('stopped').error : null;
  }

  /** What each window given answers; a session the user stopped meanwhile ends the call */
  ask(
    request: AppRequest,
    windows: readonly string[],
    seconds: number,
    front = false
  ): WindowAnswer[] {
    const answers = bineyeHost.askWindows(JSON.stringify(request), windows, seconds, front);
    if (bineyeHost.agentStopped()) throw refusal('stopped');
    return answers;
  }

  /** When each window was last used, of those that answer */
  used(windows: readonly string[]): Map<string, number> {
    const used = new Map<string, number>();
    for (const { window, result } of this.ask({ type: 'about' }, windows, ABOUT_SECONDS)) {
      const at = (result as Partial<AboutAnswer> | null | undefined)?.used;
      if (typeof at === 'number') used.set(window, at);
    }
    return used;
  }

  /** The window the user worked in last, of those that answer */
  last(windows: readonly string[]): string | null {
    return latest(this.used(windows));
  }

  private hasLeave(): boolean {
    const listed = bineyeHost.agentSettings().allowed.includes(this.name);
    // Once the settings have it they say it all: the user may take the name off the list
    if (this.allowed === 'always' && listed) this.allowed = null;
    return listed || this.allowed !== null;
  }

  /**
   * Goes on only with the user's leave: asks for it in one of these windows, the one that asks
   * already or the one used last. Throws the refusal that says why there is none
   */
  enter(windows: readonly string[]): void {
    if (!this.hasLeave()) this.askUser(windows);
    bineyeHost.showAgent();
  }

  private askUser(windows: readonly string[]): void {
    if (this.refused) throw refusal('refused');
    if (!this.name) this.client(say('mcp.app.agent'));
    const waiting = this.asked !== null && windows.includes(this.asked) ? this.asked : null;
    const window = waiting ?? this.last(windows);
    if (window === null) throw refusal('noAnswer');
    this.asked = window;
    const [answer] = this.ask({ type: 'permit' }, [window], ANSWER_SECONDS);
    if (answer.outcome === 'late') throw refusal('waiting');
    this.asked = null;
    switch ((answer.result as Partial<PermitAnswer> | null | undefined)?.answer) {
      case 'once':
        this.allowed = 'once';
        return;
      case 'always':
        this.allowed = 'always';
        return;
      case 'no':
        this.refused = true;
        throw refusal('refused');
      case 'later':
        throw refusal('later');
      default:
        // The window closed with the question, or agents were turned off meanwhile
        throw refusal(bineyeHost.agentSettings().on ? 'noAnswer' : 'off');
    }
  }
}

/** The one used last of windows with when each was */
export function latest(used: ReadonlyMap<string, number>): string | null {
  let last: string | null = null;
  for (const [window, at] of used) {
    if (last === null || at > (used.get(last) ?? 0)) last = window;
  }
  return last;
}
