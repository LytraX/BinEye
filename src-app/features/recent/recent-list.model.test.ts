/**
 * The list of recent documents under any order of openings, saves, clears, removals and the
 * switch, in windows that share one storage file (seeded): what is in it is what one window alone
 * would have, the writes of the others coming between or not. `BINEYE_RECENT_SEEDS` sets how many.
 */
import type { HostStorageRead, StorageWriteResult } from '@shared/host/bindings';
import { Rng } from '@/bitsmixer/stores/rng-test-utils';
import { createDesktopStorage, type DesktopStorage } from '@utils/store/desktop-storage';
import {
  adding,
  clearing,
  keeping,
  readRecent,
  RECENT_KEY,
  RECENT_MOST,
  removing,
} from './recent-list';

const SEEDS = Number(process.env.BINEYE_RECENT_SEEDS ?? 60);
const STEPS = 220;
const FILES = 30;
const HOUR = 3_600_000;

/** One storage file, as the host reads and writes it for each window */
function sharedFile() {
  let content: Record<string, string> = {};
  let stamp = 1;
  return {
    content: () => content,
    read: (since: string | null): HostStorageRead =>
      since === String(stamp)
        ? { status: 'unchanged' }
        : { status: 'changed', storage: { ...content }, stamp: String(stamp) },
    write(json: string, since?: string): StorageWriteResult {
      if (since !== undefined && since !== String(stamp))
        return { success: false, error: 'file-changed' };
      content = JSON.parse(json) as Record<string, string>;
      return { success: true, data: String(++stamp) };
    },
  };
}

/** The list as it should be: every change as it happens, with nothing between */
class Expected {
  keep = true;
  documents: { file: number; at: number }[] = [];

  add(file: number, at: number) {
    if (!this.keep) return;
    this.documents = [{ file, at }, ...this.documents.filter(one => one.file !== file)];
  }
  clear() {
    this.documents = [];
  }
  switch(keep: boolean) {
    if (!keep) this.clear();
    this.keep = keep;
  }
}

async function run(seed: number, removals: boolean) {
  const rng = new Rng(seed);
  const file = sharedFile();
  const errors: unknown[] = [];
  // Writes wait until the test lets them through, so another window's come between
  const waiting: (() => void)[] = [];
  const open = (): DesktopStorage =>
    createDesktopStorage(
      { ...file.content() },
      (json, since) => new Promise(resolve => waiting.push(() => resolve(file.write(json, since)))),
      { read: file.read, stamp: null, onError: error => errors.push(error) }
    );
  const windows = [open(), open()];
  const expected = new Expected();
  let removed = 0;
  let now = 1_797_000_000_000;
  let clock = 100;
  const shown = new Set([clock]);

  const settle = async () => {
    for (let i = 0; i < 12; i++) await Promise.resolve();
  };
  /** Every write done, in both windows */
  const drain = async () => {
    for (let left = true; left; ) {
      const flushed = Promise.all(windows.map(one => one.flush()));
      await settle();
      left = waiting.length > 0;
      waiting.splice(0).forEach(finish => finish());
      await settle();
      if (!left) await flushed;
    }
  };
  const check = (text: string | null) => {
    const { documents, keep } = readRecent(text);
    expect(keep).toBe(expected.keep);
    expect(documents.length).toBeLessThanOrEqual(RECENT_MOST);
    const files = documents.map(one => Number(/\d+/.exec(one.file ?? one.path)?.[0]));
    expect(new Set(files).size).toBe(files.length);
    expect(new Set(documents.map(one => one.id)).size).toBe(files.length);
    expect(documents.map(one => one.at)).toEqual(
      documents.map(one => one.at).sort((a, b) => b - a)
    );
    const should = expected.documents.map(one => one.file);
    if (!removals) expect(files).toEqual(should.slice(0, RECENT_MOST));
    // One that fell off the list's end before a removal made room doesn't come back
    expect(should).toEqual(expect.arrayContaining(files));
    expect(files.slice(0, RECENT_MOST - removed)).toEqual(
      should.slice(0, files.length).slice(0, RECENT_MOST - removed)
    );
  };

  for (let step = 0; step < STEPS; step++) {
    now += 1 + rng.int(50);
    const storage = windows[rng.int(windows.length)];
    const change = (how: Parameters<DesktopStorage['update']>[1]) => {
      storage.refresh();
      storage.update(RECENT_KEY, how);
    };
    const kind = rng.int(100);
    if (kind < 2) {
      // The clock was wrong and is put right, or the other way. Never within another window's write
      await drain();
      // An hour it never showed before: only then is nothing within `LATE` of another time
      const hours = Array.from({ length: 200 }, (_, i) => i).filter(i => !shown.has(i));
      const hour = hours[rng.int(hours.length)];
      shown.add(hour);
      now += (hour - clock) * HOUR;
      clock = hour;
    } else if (kind < 60) {
      const one = rng.int(FILES);
      const path = rng.int(2) ? `C:\\Work\\${one}.bineye` : `c:/work/${one}.BINEYE`;
      change(
        adding(`${seed}-${step}`, {
          path,
          file: `C:\\Work\\${one}.bineye`,
          tool: rng.int(2) ? 'words' : 'bitsmixer',
          at: now,
        })
      );
      expected.add(one, now);
    } else if (kind < 63) {
      change(clearing(now));
      expected.clear();
    } else if (kind < 66) {
      // A person switches what they see: never in two windows within one write
      await drain();
      const keep = !expected.keep;
      change(keeping(keep, now));
      expected.switch(keep);
      // Until it's written, the other window sees the switch off, and keeps nothing it opens
      if (keep) await drain();
    } else if (kind < 70 && removals) {
      // A person takes out a file they were told is gone: nobody opened it within the same write
      await drain();
      storage.refresh();
      const { documents } = readRecent(storage.getItem(RECENT_KEY));
      if (!documents.length) continue;
      const one = documents[rng.int(documents.length)];
      const at = Number(/\d+/.exec(one.file ?? one.path)?.[0]);
      // Opened again in the other window since this one looked: it's there
      if (expected.documents.find(({ file: its }) => its === at)?.at !== one.at) continue;
      change(removing(one, now));
      expected.documents = expected.documents.filter(({ file: its }) => its !== at);
      removed++;
    } else if (kind < 85) {
      void storage.flush();
      await settle();
    } else {
      waiting.splice(rng.int(waiting.length + 1), 1).forEach(finish => finish());
      await settle();
    }
  }
  await drain();
  windows.forEach(one => one.refresh());
  expect(errors).toEqual([]);
  check(file.content()[RECENT_KEY] ?? null);
  for (const one of windows) check(one.getItem(RECENT_KEY));
}

it.each(Array.from({ length: SEEDS }, (_, i) => i + 1))(
  'two windows over one file end with the list one window would have (seed %i)',
  seed => run(seed, false)
);

it.each(Array.from({ length: SEEDS }, (_, i) => 1000 + i))(
  'and with files gone and taken out (seed %i)',
  seed => run(seed, true)
);
