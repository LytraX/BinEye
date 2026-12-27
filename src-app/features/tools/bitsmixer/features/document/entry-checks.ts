/**
 * Compares each value that the document's file holds with what was stored (docCheck), once, in the
 * background: small steps that let whatever the user waits for go first. A step reads its entry
 * where it is by then, as a save can have put it into another container.
 */
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { BmDocCheckAt } from '@shared/tools/bitsmixer/client/types';
import type { SourceDoc } from '@shared/format/bitsmixer';
import { useDamagedValues, wholeEntry } from '@/bitsmixer/stores/damaged-values';

/** Small, since a disk can take long for it and other commands wait for its end */
const STEP_BYTES = 1 << 20;
/** Between two steps while a value is being calculated or read */
const BUSY_PAUSE_MS = 250;
/** An engine that stopped starts again, but not for one entry without an end */
const ENGINE_TRIES = 3;

interface Document {
  client(): Promise<BmClient>;
  /** The container that has the entry now */
  homeOf(entry: string): string | undefined;
}

interface Check {
  entry: string;
  after?: BmDocCheckAt;
  tries: number;
  /** Something waits for it */
  isWanted: boolean;
  /** Called at its end, for those who wait */
  onEnd: (() => void)[];
}

export class EntryChecks {
  private readonly document: Document;
  /** By entry: whether it's damaged */
  private readonly found = new Map<string, boolean>();
  private readonly waiting = new Map<string, Check>();
  private isRunning = false;
  private hurry?: () => void;

  constructor(document: Document) {
    this.document = document;
  }

  /** The document's file was read: its entries are checked; `keep`: what is known of others stays */
  begin(entries: Iterable<string>, keep = false): void {
    const all = [...entries];
    if (keep) for (const entry of all) this.found.delete(entry);
    else this.found.clear();
    this.stop();
    this.add(all);
    this.publish();
  }

  /** Checks those that nothing is known of yet */
  add(entries: Iterable<string>): void {
    for (const entry of entries) {
      if (this.found.has(entry) || this.waiting.has(entry)) continue;
      this.waiting.set(entry, { entry, tries: 0, isWanted: false, onEnd: [] });
    }
    if (this.waiting.size && !this.isRunning) void this.run();
  }

  stop(): void {
    for (const check of [...this.waiting.values()]) this.ends(check);
    this.hurry?.();
  }

  /** What is known now, for `restore` when another document couldn't take this one's place */
  held(): { found: [string, boolean][]; waiting: string[] } {
    return { found: [...this.found], waiting: [...this.waiting.keys()] };
  }

  restore({ found, waiting }: ReturnType<EntryChecks['held']>): void {
    this.begin([]);
    for (const [entry, isDamaged] of found) this.found.set(entry, isDamaged);
    this.add(waiting);
    this.publish();
  }

  isWaiting(ref: SourceDoc): boolean {
    return this.waiting.has(wholeEntry(ref) ?? '');
  }

  /** Once it's known of each of these values whether it's damaged, or can't be known */
  async known(refs: Iterable<SourceDoc>): Promise<void> {
    const wanted = [...refs].flatMap(ref => this.waiting.get(wholeEntry(ref) ?? '') ?? []);
    for (const check of wanted) check.isWanted = true;
    if (wanted.length) this.hurry?.();
    await Promise.all(wanted.map(({ onEnd }) => new Promise<void>(done => onEnd.push(done))));
  }

  private publish(): void {
    const damaged = [...this.found].flatMap(([entry, isDamaged]) => (isDamaged ? [entry] : []));
    const { entries } = useDamagedValues.getState();
    if (damaged.length !== entries.size || damaged.some(entry => !entries.has(entry)))
      useDamagedValues.setState({ entries: new Set(damaged) });
  }

  private next(): Check | undefined {
    const checks = [...this.waiting.values()];
    return checks.find(({ isWanted }) => isWanted) ?? checks[0];
  }

  private async run(): Promise<void> {
    this.isRunning = true;
    // What the sheet asks for as it appears goes first
    await this.pause();
    for (let check = this.next(); check; check = this.next()) await this.step(check);
    this.isRunning = false;
  }

  private async pause(): Promise<void> {
    if (this.next()?.isWanted) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await new Promise<void>(resolve => {
      this.hurry = resolve;
      timer = setTimeout(resolve, BUSY_PAUSE_MS);
    });
    clearTimeout(timer);
  }

  private async step(check: Check): Promise<void> {
    const { entry } = check;
    const home = this.document.homeOf(entry);
    const isGone = () => this.waiting.get(entry) !== check;
    if (home === undefined) return this.ends(check);
    try {
      const client = await this.document.client();
      if (client.pendingCount > 0) {
        await this.pause();
        if (isGone() || this.document.homeOf(entry) !== home) return;
      }
      const { damaged, ...after } = await client.docCheck(home, entry, STEP_BYTES, check.after);
      if (isGone()) return;
      check.after = after;
      if (damaged === undefined) return;
      this.found.set(entry, damaged);
      this.ends(check);
      if (damaged) this.publish();
    } catch (error) {
      if (isGone() || this.document.homeOf(entry) !== home) return;
      const isStopped = error instanceof BmError && error.code === 'engine-gone';
      // One that can't be read says so where its value is shown
      if (!isStopped || ++check.tries >= ENGINE_TRIES) this.ends(check);
    }
  }

  private ends(check: Check): void {
    this.waiting.delete(check.entry);
    for (const done of check.onEnd) done();
  }
}
