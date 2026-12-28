/**
 * The nodes that show the result of older inputs. It stays for a moment, as most values come at once and what
 * is shown would flicker, then it's shown as old, and goes: beside the new inputs it would be read as theirs.
 */

/** How long the result of older inputs looks like any other, in ms */
export const OLD_RESULT_MS = 300;
/** The longest that something old is shown, in a strip, a row or a view, in ms */
export const STALE_MS = 1000;

export class OldResults {
  private readonly since = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private due = 0;

  /** `reached`: these nodes have shown it for `ms` */
  constructor(
    private readonly ms: number,
    private readonly reached: (ids: string[]) => void
  ) {}

  /** `since`: counted from then on, when it's known to be old for longer */
  note(id: string, isOld: boolean, since = performance.now()): void {
    if (!isOld) {
      this.since.delete(id);
      return;
    }
    const was = this.since.get(id);
    if (was !== undefined && was <= since) return;
    this.since.set(id, since);
    this.wait(since);
  }

  /** Of these nodes alone */
  keep(ids: ReadonlySet<string>): void {
    for (const id of this.since.keys()) if (!ids.has(id)) this.since.delete(id);
    if (this.since.size || this.timer === null) return;
    clearTimeout(this.timer);
    this.timer = null;
  }

  private wait(since: number): void {
    const due = since + this.ms;
    if (this.timer !== null) {
      if (this.due <= due) return;
      clearTimeout(this.timer);
    }
    this.due = due;
    this.timer = setTimeout(() => this.look(), due - performance.now());
  }

  private look(): void {
    this.timer = null;
    const old: string[] = [];
    let first = Infinity;
    for (const [id, since] of this.since) {
      // A timer can come a part of a millisecond early
      if (performance.now() - since < this.ms - 1) {
        first = Math.min(first, since);
        continue;
      }
      old.push(id);
      this.since.delete(id);
    }
    if (first < Infinity) this.wait(first);
    if (old.length) this.reached(old);
  }
}
