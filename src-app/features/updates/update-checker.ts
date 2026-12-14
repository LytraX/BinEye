/**
 * When BinEye asks for its newest version, and what it keeps of the answer
 * (docs/en/architecture/UPDATES.md, "When a check runs"). No UI, and no clock or request of its
 * own: both are given.
 */
import { create } from 'zustand';
import { nanoid } from 'nanoid';
import type { UpdateCheckResult } from '@shared/host/bindings';
import type { SettingsHost } from '@utils/store/settings';
import {
  createChoiceStore,
  createUpdateStateStore,
  versionOf,
  type UpdateChoice,
  type UpdateState,
} from './update-state';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export const CHECK_EVERY = 24 * HOUR;
/** After a check that reached no server */
export const RETRY_AFTER = HOUR;
/** The first look after the start, out of the start's way */
export const FIRST_LOOK = 5_000;
/** While the app is open: how often it looks whether a check is due */
export const LOOK_EVERY = 10 * MINUTE;
/** From saying "this check is mine" to reading whether another window said it later */
export const CLAIM_WAIT = 250;

export interface UpdateCheckerDeps {
  settings: SettingsHost;
  request: () => Promise<UpdateCheckResult>;
  /** Take in what other windows stored */
  refresh: () => void;
  /** Store what is pending; resolves when it's in the file */
  flush: () => Promise<void>;
  now?: () => number;
}

/** The check the user asked for: running, or why it failed. Automatic ones show nothing */
interface AskedCheck {
  running: boolean;
  failure: UpdateCheckResult | null;
}

export type UpdateChecker = ReturnType<typeof createUpdateChecker>;

/** Whether an automatic check is due: a day after the last, an hour after one that reached nothing */
export function checkIsDue(
  { checkedAt, failedAt }: Pick<UpdateState, 'checkedAt' | 'failedAt'>,
  now: number
): boolean {
  const retryIsDue = failedAt > now || now - failedAt >= RETRY_AFTER;
  return now - checkedAt >= CHECK_EVERY && retryIsDue;
}

export function createUpdateChecker({
  settings,
  request,
  refresh,
  flush,
  now = () => Date.now(),
}: UpdateCheckerDeps) {
  const choice = createChoiceStore(settings);
  const state = createUpdateStateStore(settings);
  const asked = create<AskedCheck>(() => ({ running: false, failure: null }));
  // A version read since, by any check of any window, says more than an old failure
  state.subscribe((next, previous) => {
    if (next.latestAt !== previous.latestAt) asked.setState({ failure: null });
  });
  // The request that is out, for a second asker to wait on
  let inFlight: Promise<UpdateCheckResult> | null = null;
  let looking = false;

  const save = (patch: Partial<UpdateState>): Promise<void> => {
    state.getState().change(patch);
    state.flush();
    return flush();
  };

  /** This check becomes its day's, before its request: a copy that quits meanwhile asks no more */
  const claim = async () => {
    const before = state.getState().checkedAt;
    const id = nanoid();
    const saved = save({ checkedAt: now(), checkedBy: id });
    const isMine = () => state.getState().checkedBy === id;
    await saved;
    return { before, isMine };
  };
  type Claim = Awaited<ReturnType<typeof claim>>;

  const send = async ({ before, isMine }: Claim): Promise<UpdateCheckResult> => {
    let result: UpdateCheckResult;
    try {
      result = await request();
    } catch {
      result = { success: false, error: 'invalid' };
    }
    if (result.success && !versionOf(result.version ?? '')) {
      result = { success: false, error: 'invalid' };
    }
    refresh();
    if (result.error === 'offline') {
      // No server was reached: the day still has its check
      await save({ failedAt: now(), ...(isMine() ? { checkedAt: before } : {}) });
      return result;
    }
    const latest = result.success ? { latest: result.version ?? '', latestAt: now() } : {};
    await save({ failedAt: 0, checkedAt: now(), ...latest });
    return result;
  };

  const run = (mine: Claim): Promise<UpdateCheckResult> => {
    inFlight ??= send(mine).finally(() => {
      inFlight = null;
    });
    return inFlight;
  };

  const mayLook = () => choice.getState().updates.check === 'yes';

  /** An automatic check, if one is due and wanted */
  const look = async (): Promise<void> => {
    if (looking || inFlight) return;
    looking = true;
    try {
      refresh();
      if (!mayLook()) return;
      // The clock was set back: a day is counted from here, or no check would come until the old
      // time is reached again
      if (state.getState().checkedAt > now()) await save({ checkedAt: now() });
      if (!checkIsDue(state.getState(), now())) return;
      const mine = await claim();
      await new Promise(resolve => setTimeout(resolve, CLAIM_WAIT));
      refresh();
      if (mine.isMine() && mayLook() && !inFlight) await run(mine);
    } finally {
      looking = false;
    }
  };

  return {
    choice,
    state,
    asked,
    look,

    /** The user's own check: now, whatever the choice and the last check's time */
    async check(): Promise<void> {
      if (asked.getState().running) return;
      asked.setState({ running: true, failure: null });
      try {
        let result: UpdateCheckResult;
        if (inFlight) result = await inFlight;
        else {
          refresh();
          result = await run(await claim());
        }
        asked.setState({ failure: result.success ? null : result });
      } finally {
        asked.setState({ running: false });
      }
    },

    choose(check: UpdateChoice): void {
      choice.getState().choose(check);
      choice.flush();
      void flush();
    },

    skip(version: string): void {
      void save({ skipped: version });
    },

    /** Looks a few seconds from now, then while the app is open, and when the choice becomes yes */
    start(): () => void {
      const first = setTimeout(() => void look(), FIRST_LOOK);
      const every = setInterval(() => void look(), LOOK_EVERY);
      const stopWatching = choice.subscribe((next, previous) => {
        if (next.updates.check === 'yes' && previous.updates.check !== 'yes') void look();
      });
      return () => {
        clearTimeout(first);
        clearInterval(every);
        stopWatching();
      };
    },
  };
}
