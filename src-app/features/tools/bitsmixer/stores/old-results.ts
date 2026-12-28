/**
 * The nodes that show the result of older inputs. It stays for a moment, as most values come at once and what
 * is shown would flicker, and goes then: beside the new inputs it would be read as theirs.
 */

/** How long the result of older inputs stays, in ms */
export const OLD_RESULT_MS = 300;

export class OldResults {
  /** Since when, the oldest first */
  private readonly since = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  /** `drop`: the results of these nodes go */
  constructor(private readonly drop: (ids: string[]) => void) {}

  note(id: string, isOld: boolean): void {
    if (!isOld) this.since.delete(id);
    else if (!this.since.has(id)) this.since.set(id, performance.now());
    this.wait();
  }

  /** Of these nodes alone */
  keep(ids: ReadonlySet<string>): void {
    for (const id of this.since.keys()) if (!ids.has(id)) this.since.delete(id);
    if (this.since.size || this.timer === null) return;
    clearTimeout(this.timer);
    this.timer = null;
  }

  private wait(): void {
    if (this.timer !== null) return;
    const [first] = this.since.values();
    if (first === undefined) return;
    this.timer = setTimeout(() => this.look(), first + OLD_RESULT_MS - performance.now());
  }

  private look(): void {
    this.timer = null;
    const old: string[] = [];
    for (const [id, since] of this.since) {
      // A timer can come a part of a millisecond early
      if (performance.now() - since < OLD_RESULT_MS - 1) break;
      old.push(id);
      this.since.delete(id);
    }
    if (old.length) this.drop(old);
    this.wait();
  }
}
