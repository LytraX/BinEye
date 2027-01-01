/**
 * The replies of a document against a small model, by seeded steps: replies of each kind, the switch,
 * nodes deleted, undo and redo, saves into two files, the document discarded and BinEye killed. After
 * each step every node has the reply that the model says; a file that was just saved has each of those
 * it should once and no other, and what is covered is nowhere on the disk.
 */
import '@i18n';
import { createManifest, serializeManifest } from '@shared/format/bitsmixer';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import { isRequestNode, newRequest } from '@shared/tools/bitsmixer/projection/request';
import { hostStorage } from '@utils/store/host-storage';
import { applyHistory, flushHistory } from '@/bitsmixer/stores/history';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { Rng } from '@/bitsmixer/stores/rng-test-utils';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { containerOf } from './container-test-utils';
import type * as DesktopHost from './desktop-host-test-utils';
import { approve, contentWith, disk, killed, resetDesktopHost } from './desktop-host-test-utils';
import { Documents } from './document';
import {
  addRequest,
  allWritten,
  getReply,
  readPart,
  repliesIn,
  startServer,
  stopServer,
} from './kept-replies-test-utils';
import { BM_SESSION_KEY } from './session-record';

jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  ...jest.requireActual<typeof DesktopClient>('@shared/tools/bitsmixer/client/desktop'),
  hasDesktopHost: () => true,
  hostMatch: () => Promise.resolve('same'),
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: {
    ...jest.requireActual<typeof DesktopHost>('./desktop-host-test-utils').runtime,
    whenSynced: () => Promise.resolve(),
  },
}));
jest.mock('@shared/ui/dialog-system/ask', () => ({ ask: () => Promise.resolve('once') }));

const FILES = ['C:\\Cases\\A.bitsmixer.bineye', 'C:\\Cases\\B.bitsmixer.bineye'] as const;
const COVERED = 'never-in-a-file';
const SEEDS = 24;
const STEPS = 60;

/** What came back for a Request: its body's first bytes, and whether a document may have it */
interface Reply {
  word: string;
  isCovered: boolean;
}
type Replies = Map<string, Reply>;

const requests = () => useSheetStore.getState().nodes.filter(isRequestNode);

async function run(seed: number): Promise<void> {
  const rng = new Rng(seed);
  resetDesktopHost();
  startServer();
  hostStorage.removeItem(BM_SESSION_KEY);
  useDocStore.getState().set({ message: null, reopen: null, path: null, dirty: false });
  for (const file of FILES)
    disk.files.set(file, contentWith(serializeManifest(createManifest()), new Map()));
  approve(...FILES);
  let path: string = FILES[0];
  const start = async () => {
    const made = new Documents();
    made.start();
    await made.flush();
    return made;
  };
  let doc = await start();
  await doc.openPath(path);

  let now: Replies = new Map();
  /** By file, as it was saved last */
  const saved = new Map<string, Replies>(FILES.map(file => [file, new Map()]));
  let count = 0;
  const log: string[] = [];

  /** Those that a write has */
  const toWrite = (): Replies =>
    new Map(
      requests().flatMap(({ id, options }) => {
        const reply = now.get(id);
        return reply && !reply.isCovered && options.save ? [[id, reply] as const] : [];
      })
    );
  const pick = () => (requests().length ? rng.pick(requests()).id : null);
  const save = async (to: string) => {
    await doc.saveTo(to === path ? null : to);
    path = to;
    saved.set(path, toWrite());
    const content = disk.files.get(path) ?? '';
    const words = Object.entries(repliesIn(content)).map(([id, held = '']) => [
      id,
      held.split('|')[0],
    ]);
    expect(Object.fromEntries(words)).toEqual(
      Object.fromEntries([...toWrite()].map(([id, { word }]) => [id, word]))
    );
    expect(containerOf(content).entries.size).toBe(toWrite().size);
    expect(useDocStore.getState()).toMatchObject({ dirty: false, message: null });
  };

  const steps: Record<string, () => Promise<unknown> | unknown> = {
    add: () => (requests().length < 4 ? addRequest(rng.int(4) * 300) : undefined),
    async send() {
      const id = pick() ?? addRequest();
      const kind = rng.int(5);
      const word = `word${++count}`;
      const isCovered = kind === 0;
      // From 64 KiB on the engine has it as a file
      const rest = `|${(isCovered ? COVERED : 'x').repeat(kind === 1 ? 70_000 : 3)}`;
      await getReply(id, {
        body: word + rest,
        ...(isCovered && { covered: ['API_KEY'] }),
        ...(kind === 2 && { headers: { 'Set-Cookie': `sid=${COVERED}` } }),
      });
      now.set(id, { word, isCovered });
    },
    async fail() {
      const id = pick();
      if (id) await getReply(id, { error: { code: 'timeout' } });
    },
    toggle() {
      const id = pick();
      const node = requests().find(one => one.id === id);
      if (node)
        useSheetStore
          .getState()
          .editRequest(node.id, { options: { ...newRequest().options, save: !node.options.save } });
    },
    remove() {
      const id = pick();
      if (id) useSheetStore.getState().removeNode(id);
    },
    forget() {
      const id = pick();
      if (!id) return;
      doc.removeReply(id);
      now.delete(id);
    },
    undo: () => applyHistory('undo'),
    redo: () => applyHistory('redo'),
    write: () => doc.flush(),
    save: () => save(path),
    saveAs: () => save(rng.pick(FILES)),
    async discard() {
      path = rng.pick(FILES);
      await doc.openPath(path, true);
      await doc.flush();
      now = new Map(saved.get(path));
    },
    async crash() {
      await doc.flush();
      const kept = toWrite();
      doc.retire();
      killed()();
      doc = await start();
      await doc.flush();
      now = kept;
    },
  };
  const often = ['send', 'send', 'send', 'undo', 'save', 'toggle', 'write'];
  const names = [...Object.keys(steps), ...often];

  for (let at = 0; at < STEPS; at++) {
    const name = at ? rng.pick(names) : 'add';
    log.push(name);
    try {
      await steps[name]();
      flushHistory();
      for (const { id } of requests()) {
        const shown = (await readPart(id))?.split('|')[0];
        expect([id, shown]).toEqual([id, now.get(id)?.word]);
      }
      expect(allWritten()).not.toContain(COVERED);
    } catch (error) {
      throw new Error(`seed ${seed}, after ${log.join(' ')}: ${String(error)}`);
    }
  }
  doc.retire();
}

afterEach(stopServer);

it.each(Array.from({ length: SEEDS }, (_, seed) => seed + 1))('seed %i', run);
