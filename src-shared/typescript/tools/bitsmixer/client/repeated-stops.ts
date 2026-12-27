/**
 * Whether it helps to ask a new engine again. What ended an engine may end each one after it, while everything
 * else on the sheet gets its answers in between: so it's counted for each call, how many engines in a row ended
 * without an answer to it.
 */

/** A call that waits for its answer */
export interface OpenCall {
  readonly key: string;
  /** An engine has it now: one that ends leaves it without an answer */
  sent: boolean;
}

/** As many engines as may end at one call before it isn't made again by itself */
export const MOST_STOPS = 2;

export class RepeatedStops {
  private readonly counts = new Map<string, number>();
  private readonly open = new Set<OpenCall>();

  begin(key: string, sent = true): OpenCall {
    const call = { key, sent };
    this.open.add(call);
    return call;
  }

  /** The engine ended: what it had been asked, each once. `counts`: as a stop of its own */
  stopped(counts: boolean): string[] {
    const sent = [...this.open].filter(call => call.sent);
    for (const call of sent) call.sent = false;
    const keys = [...new Set(sent.map(call => call.key))];
    if (!counts) return [];
    for (const key of keys) this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
    return keys;
  }

  end(call: OpenCall, answered: boolean): void {
    this.open.delete(call);
    if (answered) this.counts.delete(call.key);
  }

  /** A call of this key stopped too many engines */
  isRepeated(key: string): boolean {
    return (this.counts.get(key) ?? 0) >= MOST_STOPS;
  }

  /** One of the calls without an answer yet stopped too many engines */
  get isRepeatedNow(): boolean {
    return [...this.open].some(call => this.isRepeated(call.key));
  }
}
