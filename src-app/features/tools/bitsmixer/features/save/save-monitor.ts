/**
 * A monitor's Save the data as a file… (save-value.ts): the value wired into it, read from the
 * engine a window at a time and written through the engine into the file the host opened
 * (`saveBytesAs`, the sources' save path). A save that fails says why in a quiet notice along the
 * canvas's bottom (save-notice.tsx); one the user cancels says nothing.
 */
import { create } from 'zustand';
import { engineEndOf } from '@/bitsmixer/engine/graph-glue';
import { runtime } from '@/bitsmixer/engine/runtime';
import { saveBytesAs } from '@/bitsmixer/features/document/links';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { missingInput, wiredPort } from '@/bitsmixer/stores/ports';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { MONITOR_IN } from '@shared/tools/bitsmixer/projection/sheet';
import {
  copyInChunks,
  extensionOf,
  SAVE_CHUNK,
  saveBlocked,
  suggestedName,
  type SaveBlocked,
} from './save-value';

const PRIORITY = 3;

interface SaveNoticeState {
  /** Why the last save failed, or null */
  failed: string | null;
  /** Counts the notices, so the same reason twice shows again for its full time */
  seq: number;
  show: (why: string) => void;
  hide: () => void;
}

export const useSaveNotice = create<SaveNoticeState>()(set => ({
  failed: null,
  seq: 0,
  show: why => set(s => ({ failed: why, seq: s.seq + 1 })),
  hide: () => set({ failed: null }),
}));

/** The menu's entry: the save, its failure shown rather than lost */
export function saveMonitorDataFromMenu(monitor: string): void {
  saveMonitorData(monitor).catch((error: unknown) =>
    useSaveNotice.getState().show(error instanceof Error ? error.message : String(error))
  );
}

interface MonitorValue {
  /** The engine's node and port of the value */
  node: string;
  port: string | undefined;
  /** The node upstream's title: the name a save suggests */
  upstream: string;
}

function valueOf(monitor: string): MonitorValue | null {
  const s = useSheetStore.getState();
  const e = s.edges.find(x => x.to.node === monitor && x.to.port === MONITOR_IN);
  if (!e) return null;
  const end = engineEndOf(s, e.from);
  if (!end) return null;
  return {
    node: end.node,
    port: wiredPort(s, { node: monitor, port: MONITOR_IN }),
    upstream: nodeTitle(s.nodes.find(n => n.id === e.from.node)),
  };
}

/** Why the monitor's save is greyed now, or null */
export function monitorSaveBlocked(monitor: string): SaveBlocked {
  const s = useSheetStore.getState();
  const v = valueOf(monitor);
  const engine = useEngineStore.getState();
  return saveBlocked({
    wired: v !== null,
    missingInput: missingInput(s, monitor) !== null,
    cancelled: v ? engine.cancelled[v.node] === true : false,
    failed: v ? !!engine.results[v.node]?.error : false,
  });
}

/** Saves the monitor's value as a file the user chooses; the path where the host gives one */
export async function saveMonitorData(monitor: string): Promise<string | null> {
  const v = valueOf(monitor);
  if (!v || monitorSaveBlocked(monitor)) return null;
  const client = await runtime.ensureClient();
  const read = async (offset: number, length: number) =>
    (await client.request(v.node, v.port, offset, length, { priority: PRIORITY }).result).bytes;
  // The first window names the file's type; it's written first, not read again
  const head = await client.request(v.node, v.port, 0, SAVE_CHUNK, { priority: PRIORITY }).result;
  const size = head.size;
  const whole = head.bytes.length < SAVE_CHUNK || (size !== null && size <= SAVE_CHUNK);
  const name = suggestedName(null, v.upstream, extensionOf(head.bytes, whole));
  return saveBytesAs(
    name,
    async (c, file) => {
      await copyInChunks(
        read,
        (at, bytes, last) => c.fileWrite(file, at, bytes, last).then(() => undefined),
        size,
        head.bytes
      );
    },
    `monitor-${monitor}`
  );
}
