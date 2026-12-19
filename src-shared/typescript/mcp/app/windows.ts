/** What the tools of the open app do with its windows: to the front, and a new one */
import type { WindowAnswer } from '../../headless/host';
import { say } from '../../headless/texts';
import type { JsonSchema } from '../arguments';
import { ToolRefusal } from '../tool';
import type { FrontAnswer } from './messages';
import { bounded, ID_MOST } from './open';
import {
  ANSWER_SECONDS,
  nobody,
  otherVersion,
  PAGE_SECONDS,
  refusal,
  type AppSession,
} from './session';

/** How long BinEye may take from its start to its page */
export const START_SECONDS = 30;
/** What a call may take beside the user's answer */
const WORK_SECONDS = 35;
export const CALL_SECONDS = ANSWER_SECONDS + WORK_SECONDS;

export const ERROR: JsonSchema = {
  type: 'object',
  properties: { key: { type: 'string' }, text: { type: 'string' } },
};

/** Why a window has nothing to say; undefined for one that answered, or closed meanwhile */
export function silence(answer: WindowAnswer): string | undefined {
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

export const windowGone = (window: string): ToolRefusal =>
  new ToolRefusal({
    key: 'mcp.app.windowGone',
    text: say('mcp.app.windowGone', { window: bounded(window, ID_MOST) }),
  });

/**
 * Brings a window to the front, and gives what is really in front after. `opened`: a document came
 * into it just now, which is told also when the window is gone
 */
export function toFront(
  session: AppSession,
  window: string,
  opened = false
): Record<string, unknown> {
  const [answer] = session.ask({ type: 'front' }, [window], PAGE_SECONDS, true);
  const gone = answer.outcome === 'gone' ? windowGone(window) : null;
  if (gone && !opened) throw gone;
  const why = gone ? gone.error.text : silence(answer);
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

/** Starts BinEye beside the windows there are, and gives the new ones once a page answers */
export function startWindow(
  session: AppSession,
  fresh: boolean,
  besides: readonly string[]
): string[] {
  const until = Date.now() + START_SECONDS * 1000;
  if (!bineyeHost.startApp(fresh)) throw refusal('notStarted');
  const windows = bineyeHost
    .windows(START_SECONDS, besides)
    .filter(window => !besides.includes(window));
  // Its page answers once it has loaded, and shows the question only then. Both waits are of one
  // time, so that the call's own leaves room for the user's answer
  const left = Math.max(1, (until - Date.now()) / 1000);
  const answers = session.ask({ type: 'list' }, windows, left);
  if (!answers.some(({ outcome }) => outcome === 'answered')) throw nobody(answers, 'notOpened');
  return windows;
}
