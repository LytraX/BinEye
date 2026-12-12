import type { HistoryOutcome } from '@/bitsmixer/stores/history';
import { createRequestQueue } from './history-requests';

/**
 * The page's side of VS Code's list of steps: the steps the page reports to the extension, and
 * the requests the extension forwards from VS Code's undo and redo. The page's history and VS
 * Code's list stay the same list through these two rules:
 * - a request waits while the page is busy and runs in order, because VS Code has moved its place
 *   in its list already;
 * - a revert holds the requests for its whole length, and the ones asked before it are answered
 *   as done without being applied, because the revert reset VS Code's place.
 */
export interface EditReport {
  step: number;
  label: string;
  dirty: boolean;
}

export type HistoryReply = Record<string, unknown>;

export interface VsHistoryDeps {
  send(edit: EditReport): void;
  /** `busy`: work that ends by itself (a save, a load, a reopen); `never`: the page is gone */
  state(): 'free' | 'busy' | 'never';
  apply(direction: 'undo' | 'redo', step: number): HistoryOutcome;
  dirty(): boolean;
  refused(direction: 'undo' | 'redo', step: number, outcome: string): void;
  pollMs?: number;
}

interface Request {
  direction: 'undo' | 'redo';
  step: number;
  /** The revert count when it was asked: a revert since makes it moot */
  epoch: number;
}

export class VsHistory {
  private epoch = 0;
  private reverting = false;
  private readonly queue: (request: Request) => Promise<HistoryReply>;

  constructor(private readonly deps: VsHistoryDeps) {
    this.queue = createRequestQueue<Request, HistoryReply>({
      state: () => (this.reverting ? 'busy' : deps.state()),
      run: ({ direction, step }) => {
        const outcome = deps.apply(direction, step);
        const ok = outcome === 'applied' || outcome === 'skipped';
        if (!ok) deps.refused(direction, step, outcome);
        return { ok, outcome, dirty: deps.dirty() };
      },
      superseded: request => request.epoch < this.epoch,
      // VS Code's revert reset its place in its list: the step it asked for is not one to take
      supersede: () => ({ ok: true, outcome: 'superseded', dirty: deps.dirty() }),
      refuse: ({ direction, step }) => {
        deps.refused(direction, step, 'unavailable');
        return { ok: false, outcome: 'unavailable', dirty: deps.dirty() };
      },
      pollMs: deps.pollMs,
    });
  }

  /** A step opened or ended: the extension is told now, so its list is the page's */
  report(edit: EditReport): void {
    this.deps.send(edit);
  }

  /** VS Code asked for a step of its list */
  request(direction: 'undo' | 'redo', step: number): Promise<HistoryReply> {
    return this.queue({ direction, step, epoch: this.epoch });
  }

  /** The document is loaded again from its file: the requests wait for the whole load */
  async revert<T>(load: () => Promise<T>): Promise<T> {
    this.epoch += 1;
    this.reverting = true;
    try {
      return await load();
    } finally {
      this.reverting = false;
    }
  }
}
