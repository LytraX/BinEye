/** A server and a desktop in memory, for the tests of what a document keeps of replies */
import { base64ToBytes } from '@shared/utils/base64';
import type { ManifestDoc } from '@shared/format/bitsmixer';
import type { RequestCall, RequestsHost } from '@shared/tools/bitsmixer/requests';
import {
  fakeRequests,
  type FakeReply,
  type FakeRequests,
  type FakeValue,
} from '@shared/tools/bitsmixer/requests-test-utils';
import type { ReplyValues } from '@shared/tools/bitsmixer/projection/request-graph';
import type { BmInputValue } from '@shared/tools/bitsmixer/client/types';
import { send } from '@/bitsmixer/features/request/send';
import { factsOf } from '@/bitsmixer/stores/replies';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { client, containerOf, disk } from './desktop-host-test-utils';

export const server: { answer: FakeReply; host: FakeRequests } = {
  answer: {},
  host: fakeRequests(),
};

/** What it sends to gives `server.answer`, and a large part is a file that the engine has open */
export function startServer(nodeValue?: (node: string) => FakeValue): void {
  server.answer = {};
  server.host = fakeRequests({ answer: () => server.answer, nodeValue });
  const ask = server.host.bmRequests.bind(server.host);
  const withFiles = async (call: RequestCall): Promise<unknown> => {
    const given = await ask(call);
    if (call.op !== 'file' || !given || !('file' in given)) return given;
    const { id, part } = call;
    const all = await ask({ op: 'body', id, part, offset: 0, length: 1 << 30 });
    const bytes = all && 'base64' in all ? base64ToBytes(all.base64) : null;
    return { ...given, ...(await client.openFile(new File([(bytes ?? []) as BlobPart], 'part'))) };
  };
  Object.assign(globalThis, server.host, { bmRequests: withFiles as RequestsHost['bmRequests'] });
}

export const stopServer = (): void => void Reflect.deleteProperty(globalThis, 'bmRequests');

export function addRequest(y = 0): string {
  const store = useSheetStore.getState();
  const id = store.addNode({ kind: 'request.http' }, { x: 0, y });
  store.editRequest(id, { address: 'https://api.example.com/items' });
  return id;
}

export async function getReply(node: string, answer: FakeReply): Promise<void> {
  server.answer = answer;
  await send(node, window);
}

const textOf = async (value: BmInputValue | undefined): Promise<string | null> =>
  value ? Buffer.from(await client.readInputBytes(value, 0, 64 << 10)).toString() : null;

/** The start of what the engine reads for an output */
export const readPart = (
  node: string,
  part: keyof Pick<ReplyValues, 'body' | 'raw' | 'cookies'> = 'body'
): Promise<string | null> => textOf(factsOf(node).kept?.values[part]);

export const manifestOf = (content = ''): ManifestDoc =>
  JSON.parse(containerOf(content).manifest) as ManifestDoc;

/** All that is on the disk, in whatever form BinEye would write it */
export const allWritten = (): string =>
  JSON.stringify([...disk.files, ...disk.work, ...disk.notes]);

/** The bytes of each reply in a file, by its Request */
export function repliesIn(content = ''): Record<string, string | undefined> {
  const { entries } = containerOf(content);
  const { sheets, sources } = manifestOf(content);
  const all = sheets.flatMap(({ nodes }) => nodes as { id: string; source?: string }[]);
  return Object.fromEntries(
    all.flatMap(({ id, source }) => {
      const ref = sources.find(one => one.id === source);
      return ref && 'reply' in ref && 'entry' in ref
        ? [[id, entries.get(String(ref.entry))] as const]
        : [];
    })
  );
}
