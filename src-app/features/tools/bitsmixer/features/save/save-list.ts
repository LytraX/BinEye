import i18n from 'i18next';
import { ask } from '@shared/ui/dialog-system/ask';
import { focusedWindow } from '@ui/owner-window';
import { windowValueKey } from '@/bitsmixer/engine/value-keys';
import { runtime } from '@/bitsmixer/engine/runtime';
import type { FillFile } from '@/bitsmixer/features/document/links';
import { coversInto, mayBeSaved } from '@/bitsmixer/features/secrets/covers';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { readListInfo, readListItem } from '@shared/tools/bitsmixer/list-read';
import { imageOpId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { extensionOf, listSaveName } from '@shared/tools/bitsmixer/save-name';
import { saveFailureText, startRun, valueOf } from './save-monitor';
import { SAVE_CHUNK, SaidError, SaveCancelled, writeInStretches } from './save-value';
import { steadyReads } from './steady-reads';

const PRIORITY = 3;
const K = 'tools.bitsmixer.nodes.save.folder';

export function savesList(type: string | undefined): boolean {
  return type === 'list<bytes>' || type === 'list<image>';
}

export interface ListFolder {
  /** The same for one folder, however it was chosen */
  identity: string;
  name: string;
  caseSensitive: boolean;
  names(): Promise<readonly string[]>;
  write(name: string, replace: boolean, fill: FillFile, signal: AbortSignal): Promise<void>;
}

export interface ListWritten {
  count: number;
  size: number;
  /** Files with these names and other numbers, there before and not written now */
  remaining: number;
}

/** From this many files on, the first write asks */
const MANY_FILES = 1000;

/**
 * What isn't asked again while the document is open, by node and folder: the names this node wrote
 * or was told to replace, and the longest list it was told to write. Another node that writes into
 * the same folder asks for itself, as the files there are not its own
 */
const known = new Map<string, { names: Set<string>; many: number }>();
const writing = new Set<string>();

useDocStore.subscribe((now, before) => {
  if (
    now.docId !== before.docId ||
    (now.closing && !before.closing) ||
    (now.busy === 'opening' && before.busy !== 'opening')
  )
    known.clear();
});

function invalidList() {
  return new BmError('op-error', 'Invalid list', { key: 'engine.errors.listInvalid' });
}

export async function writeList(
  monitor: string,
  title: string | undefined,
  folder: ListFolder
): Promise<ListWritten | null> {
  const v = valueOf(monitor);
  if (!v || v.missing || !savesList(v.type)) return null;
  const shown = coversInto(monitor);
  if (!(await mayBeSaved(shown))) return null;
  if (writing.has(folder.identity)) throw new SaidError(i18n.t(`${K}.inUse`));
  writing.add(folder.identity);
  const win = focusedWindow();
  const stop = new AbortController();
  const { signal } = stop;
  const doc = useDocStore.getState().docId;
  let run: ReturnType<typeof startRun> | undefined;
  let count = 0;
  let written = 0;
  let size = 0;
  /** The file being written */
  let at: string | undefined;
  const keyOf = (node: string, port: string | undefined) =>
    windowValueKey(useEngineStore.getState().keys, node, port);
  const normalize = (name: string) => (folder.caseSensitive ? name : name.toLowerCase());
  const asked = known.get(`${monitor}\n${folder.identity}`) ?? { names: new Set(), many: 0 };
  known.set(`${monitor}\n${folder.identity}`, asked);
  const permitted = asked.names;
  try {
    const client = await runtime.ensureClient({ now: true, shown });
    const still = steadyReads(
      client,
      () => {
        const current = valueOf(monitor);
        return useDocStore.getState().docId === doc &&
          current?.node === v.node &&
          current.port === v.port
          ? keyOf(v.node, v.port)
          : undefined;
      },
      { signal }
    );
    const options = { priority: PRIORITY, signal, shown };
    const list = await still.first(() => readListInfo(client, v.node, v.port, PRIORITY, signal));
    if (!list || (list.item !== 'image' && list.item !== 'bytes')) throw invalidList();
    count = list.count;
    if (!count) return null;
    if (count > MANY_FILES && count > asked.many) {
      const goOn = await ask({
        title: i18n.t(`${K}.largeTitle`),
        content: i18n.t(`${K}.largeQuestion`, { count }),
        buttons: [{ label: i18n.t('tools.bitsmixer.nodes.save.write'), value: true }],
        cancel: i18n.t('ui.cancel'),
        icon: 'prompt',
      });
      if (!goOn) return null;
      asked.many = count;
    }

    const png = list.item === 'image';
    run = startRun(count, stop, win, true);
    const files: { name: string; offset: number; length: number }[] = [];
    const stems = new Set<string>();
    const existing = new Set((await folder.names()).map(normalize));
    for (let index = 0; index < count; index++) {
      signal.throwIfAborted();
      const item = png
        ? null
        : await still.next(() =>
            readListItem(client, v.node, v.port, list, index, 8, PRIORITY, signal)
          );
      if (!png && (!item || item.offset + item.length > list.indexOffset)) throw invalidList();
      let ext = '.png';
      if (item && extensionOf(item.head, false) !== '.png') {
        const length = Math.min(item.length, SAVE_CHUNK);
        const head =
          length === item.head.length
            ? item.head
            : (
                await still.next(
                  () => client.request(v.node, v.port, item.offset, length, options).result
                )
              ).bytes;
        ext = extensionOf(head, head.length === item.length);
      }
      const { name, stem } = listSaveName(title, v.upstream, ext, index, count);
      stems.add(normalize(stem));
      files.push({ name, offset: item?.offset ?? 0, length: item?.length ?? 0 });
    }
    const replacements = files
      .map(file => normalize(file.name))
      .filter(name => existing.has(name) && !permitted.has(name));
    if (replacements.length) {
      const replace = await ask({
        title: i18n.t(`${K}.replaceTitle`),
        content: i18n.t(`${K}.replaceQuestion`, {
          count: replacements.length,
          total: count,
          name: folder.name,
        }),
        buttons: [{ label: i18n.t(`${K}.replace`), value: true, color: 'danger' }],
        cancel: i18n.t('ui.cancel'),
        icon: 'warning',
      });
      if (!replace) return null;
      for (const name of replacements) permitted.add(name);
    }
    signal.throwIfAborted();

    const source = png ? imageOpId('png', v.node, v.endPort) : v.node;
    const port = png ? 'out' : v.port;
    const encoded = png
      ? await still.next(() => readListInfo(client, source, port, PRIORITY, signal))
      : null;
    if (png && (encoded?.item !== 'bytes' || encoded.count !== count)) throw invalidList();
    for (const [index, item] of files.entries()) {
      signal.throwIfAborted();
      const range = encoded
        ? await still.next(() =>
            readListItem(client, source, port, encoded, index, 0, PRIORITY, signal)
          )
        : item;
      if (!range || (encoded && range.offset + range.length > encoded.indexOffset))
        throw invalidList();
      const name = normalize(item.name);
      at = item.name;
      await folder.write(
        item.name,
        permitted.has(name),
        async (engine, file) => {
          const got = await writeInStretches(async (at, length, last) => {
            signal.throwIfAborted();
            return (
              await still.next(() =>
                engine.writeValue(
                  source,
                  port,
                  range.offset + at,
                  length,
                  { file, at, last },
                  options
                )
              )
            ).written;
          }, range.length);
          if (got !== range.length) throw invalidList();
          signal.throwIfAborted();
          still.same();
        },
        signal
      );
      size += range.length;
      permitted.add(name);
      at = undefined;
      run.wrote(++written);
    }
    // Of a longer list, and of one long enough for another width: `ball-07.png` beside `ball-7.png`
    const now = new Set(files.map(file => normalize(file.name)));
    const remaining = [...existing].filter(name => {
      const match = /^(.*)-\d+\.[^.]+$/.exec(name);
      return match && stems.has(match[1]) && !now.has(name);
    }).length;
    return { count, size, remaining };
  } catch (error) {
    const why = signal.aborted ? signal.reason : error;
    if (!count) throw why;
    const stopped = i18n.t(`${K}.stopped`, { written, total: count });
    throw new SaidError(
      why instanceof SaveCancelled ? stopped : saveFailureText(why, { written, total: count, at })
    );
  } finally {
    run?.end();
    writing.delete(folder.identity);
  }
}
