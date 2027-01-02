/**
 * Compares each value that the document's file holds with what was stored (docCheck), once, in the
 * background: small steps that let whatever the user waits for go first. A step reads its entry
 * where it is by then, as a save can have put it into another container.
 *
 * What was found is kept by the entry's name: an entry is written once, and a document that's open
 * never gives a name twice (`names`). A damaged value that comes back as new bytes, as a field's own
 * undo types it, is led back to its entry (`compare`).
 */
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { BmDocCheckAt, BmInputValue } from '@shared/tools/bitsmixer/client/types';
import { PIECE } from '@shared/tools/bitsmixer/client/read-whole';
import { refWithPatch } from '@shared/tools/bitsmixer/edit/input-value';
import { embeddedValue, patchOfRef } from '@shared/tools/bitsmixer/projection/embedded-data';
import {
  isEmbedded,
  isKnownSourceDoc,
  type EmbeddedSourceDoc,
  type SourceDoc,
} from '@shared/format/bitsmixer/schema';
import { hexToBytes } from '@shared/utils/hex';
import { sameBytes } from '@shared/utils/same-bytes';
import { MEMORY_EDIT_MAX } from '@/bitsmixer/features/input-editor/use-input-bytes';
import { baseSizeOf } from '@/bitsmixer/features/input-editor/patched-bytes';
import { useDamagedValues, wholeEntry } from '@/bitsmixer/stores/damaged-values';
import { isScopedSource } from '@/bitsmixer/stores/open-chain';
import { useSourceStore, type SourceRuntime } from '@/bitsmixer/stores/source-store';

/** Small, since a disk can take long for it and other commands wait for its end */
const STEP_BYTES = 1 << 20;
/** Between two steps while a value is being calculated or read */
export const BUSY_PAUSE_MS = 250;
/** An engine that stopped starts again, but not for one entry without an end */
const ENGINE_TRIES = 3;
/** A check that failed is made again on its own up to here, and after that only for who asks */
const MOST_TRIES = 6;

interface Document {
  client(): Promise<BmClient>;
  /** The container that has the entry now */
  homeOf(entry: string): string | undefined;
  /** The source's value is this damaged one: it reads that one's entry from now on */
  readAgain(source: SourceRuntime, damaged: EmbeddedSourceDoc): void;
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

type Source = Pick<SourceRuntime, 'ref' | 'value' | 'size'>;
type ReadValue = Extract<BmInputValue, { hex: string } | { file: string } | { entry: unknown }>;

export class EntryChecks {
  private readonly document: Document;
  /** The file's entries, each as a value without edits names it */
  private readonly values = new Map<string, EmbeddedSourceDoc>();
  /** By entry: whether it's damaged */
  private readonly found = new Map<string, boolean>();
  private readonly waiting = new Map<string, Check>();
  /** Those that couldn't be checked, and how often that was tried */
  private readonly failed = new Map<string, number>();
  /** The references whose values aren't one of the damaged ones */
  private compared = new WeakSet<object>();
  private comparing = Promise.resolve();
  private isRunning = false;
  private hurry?: () => void;

  constructor(document: Document) {
    this.document = document;
  }

  /** The document's file was read: its values are checked; `keep`: what is known of others stays */
  begin(values: readonly EmbeddedSourceDoc[], keep = false): void {
    this.stop();
    if (!keep) for (const one of [this.values, this.found, this.failed]) one.clear();
    const all = values.map(value => value.entry);
    for (const value of values) this.values.set(value.entry, whole(value));
    for (const entry of all) {
      this.found.delete(entry);
      this.failed.delete(entry);
    }
    this.compared = new WeakSet();
    this.add(all);
    this.publish();
  }

  /** Every entry that something can still be known of: no new one takes such a name */
  names(): Iterable<string> {
    return this.values.keys();
  }

  /** Checks those of the file's that nothing is known of yet */
  add(entries: Iterable<string>): void {
    for (const entry of entries) {
      if (!this.values.has(entry) || this.found.has(entry) || this.waiting.has(entry)) continue;
      const tries = this.failed.get(entry) ?? 0;
      this.failed.delete(entry);
      this.waiting.set(entry, { entry, tries, isWanted: false, onEnd: [] });
    }
    if (this.waiting.size && !this.isRunning) void this.run();
  }

  /** The engine answers: what it failed at is tried again */
  again(): void {
    if (this.failed.size)
      this.add([...this.failed].flatMap(([entry, tries]) => (tries < MOST_TRIES ? entry : [])));
  }

  stop(): void {
    for (const check of [...this.waiting.values()]) this.ends(check);
    this.hurry?.();
  }

  /** What is known now, for `restore` when another document couldn't take this one's place */
  held(): { values: EmbeddedSourceDoc[]; found: [string, boolean][]; failed: [string, number][] } {
    return { values: [...this.values.values()], found: [...this.found], failed: [...this.failed] };
  }

  restore({ values, found, failed }: ReturnType<EntryChecks['held']>): void {
    this.begin([]);
    for (const value of values) this.values.set(value.entry, value);
    for (const [entry, isDamaged] of found) this.found.set(entry, isDamaged);
    for (const [entry, tries] of failed) this.failed.set(entry, tries);
    this.add([...this.values.keys()].filter(entry => !this.failed.has(entry)));
    this.publish();
  }

  /** Whether `known` has something to do for it */
  isWaiting(source: Source): boolean {
    const entry = wholeEntry(source.ref) ?? '';
    return this.waiting.has(entry) || this.failed.has(entry) || this.alike(source).length > 0;
  }

  /** Once it's known of each of these values whether it's damaged, or can't be known */
  async known(refs: Iterable<SourceDoc>): Promise<void> {
    const entries = [...refs].flatMap(ref => wholeEntry(ref) ?? []);
    this.add(entries.filter(entry => this.failed.has(entry)));
    const wanted = entries.flatMap(entry => this.waiting.get(entry) ?? []);
    for (const check of wanted) check.isWanted = true;
    if (wanted.length) this.hurry?.();
    await Promise.all(wanted.map(({ onEnd }) => new Promise<void>(done => onEnd.push(done))));
    await this.compare();
  }

  /**
   * Each value that is a damaged one again reads its entry again. Stored as the new bytes it came
   * back as, nothing could tell any more that it's damaged
   */
  compare(): Promise<void> {
    if (useDamagedValues.getState().entries.size)
      this.comparing = this.comparing.then(async () => {
        for (const source of Object.values(useSourceStore.getState().sources))
          await this.compareOne(source);
      });
    return this.comparing;
  }

  private async compareOne(source: SourceRuntime): Promise<void> {
    const { compared } = this;
    const alike = this.alike(source);
    if (!alike.length) return;
    let isSure = true;
    for (const value of alike)
      try {
        const client = await this.document.client();
        if (await this.isSame(client, source, value)) return this.document.readAgain(source, value);
      } catch {
        // It's asked again with the next change. A save can have dropped the entry of one, and
        // the source's value can be another
        isSure = false;
      }
    if (isSure) compared.add(source.ref);
  }

  /** The damaged values that it could be, by its size */
  private alike({ ref, value, size }: Source): EmbeddedSourceDoc[] {
    if (!canRead(value) || !isKnownSourceDoc(ref) || ref.kind !== 'data') return [];
    // A field writes a larger value in windows, whose undo names the entry again, but for a List's:
    // it types all of its bytes. To read a large one again would hold up each save
    if (!('hex' in value) && (size ?? 0) > MEMORY_EDIT_MAX) return [];
    if (isScopedSource(ref.id)) return [];
    if (this.values.has(wholeEntry(ref) ?? '') || this.compared.has(ref)) return [];
    return [...useDamagedValues.getState().entries].flatMap(entry => {
      const damaged = this.values.get(entry);
      const isOther = !damaged || 'reply' in damaged || damaged.size !== size;
      return !isOther && this.document.homeOf(entry) ? damaged : [];
    });
  }

  private async isSame(
    client: BmClient,
    { value, size }: SourceRuntime,
    damaged: EmbeddedSourceDoc
  ): Promise<boolean> {
    const total = size ?? 0;
    for (let at = 0; at < total; at += PIECE) {
      const home = this.document.homeOf(damaged.entry);
      const stored = home === undefined ? null : embeddedValue(damaged, home);
      if (!canRead(value) || !canRead(stored)) return false;
      const length = Math.min(PIECE, total - at);
      const [one, other] = await Promise.all([
        partOf(client, value, at, length),
        partOf(client, stored, at, length),
      ]);
      if (!sameBytes(one, other)) return false;
    }
    return true;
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
      if (damaged) {
        this.compared = new WeakSet();
        this.publish();
      }
      this.ends(check);
      if (damaged) void this.compare();
    } catch (error) {
      if (isGone() || this.document.homeOf(entry) !== home) return;
      const isStopped = error instanceof BmError && error.code === 'engine-gone';
      // One that can't be read says so where its value is shown
      if (++check.tries < ENGINE_TRIES && isStopped) return;
      this.failed.set(entry, check.tries);
      this.ends(check);
    }
  }

  private ends(check: Check): void {
    this.waiting.delete(check.entry);
    for (const done of check.onEnd) done();
  }
}

/** Whether a container has other bytes by now than those an entry was stored with, or none */
export async function isEntryLost(client: BmClient, doc: string, entry: string): Promise<boolean> {
  try {
    for (let after: BmDocCheckAt | undefined; ; ) {
      const { damaged, ...at } = await client.docCheck(doc, entry, STEP_BYTES, after);
      if (damaged !== undefined) return damaged;
      after = at;
    }
  } catch (error) {
    if (error instanceof BmError && error.code === 'document') return true;
    throw error;
  }
}

/** The value as it was before the edits over it */
function whole(value: EmbeddedSourceDoc): EmbeddedSourceDoc {
  const ref = refWithPatch(value, [], baseSizeOf(value.size, patchOfRef(value)));
  return isEmbedded(ref) ? ref : value;
}

const canRead = (value: BmInputValue | null): value is ReadValue =>
  !!value && ('hex' in value || 'file' in value || 'entry' in value);

/** Typed bytes are in the page */
const partOf = async (
  client: BmClient,
  value: ReadValue,
  at: number,
  length: number
): Promise<Uint8Array> =>
  'hex' in value
    ? hexToBytes(value.hex.slice(2 * at, 2 * (at + length)))
    : client.readInputBytes(value, at, length);
