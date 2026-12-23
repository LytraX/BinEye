/** What the Save to file node says of its file after a write that failed on the desktop. */
import { SaveFailed, type FillFile } from '@/bitsmixer/features/document/links';
import { saveNodeHost } from './save-node-host';

const scope = { doc: 'd1', path: 'C:/x/a.bitsmixer.bineye', slot: null, file: null };
jest.mock('@/bitsmixer/features/document/document', () => ({
  documents: { host: 'desktop', saveNodeScope: () => scope },
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve({}) },
}));
const mockDocFile = jest.fn();
jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  ...jest.requireActual<object>('@shared/tools/bitsmixer/client/desktop'),
  docFile: (_: unknown, request: { op: string }) => mockDocFile(request) as unknown,
}));
jest.mock('./save-monitor', () => ({
  writeMonitorValue: (
    _node: string,
    _title: string,
    target: (name: string, fill: FillFile) => Promise<unknown>
  ) => target('a.bin', () => Promise.reject(new Error('stopped'))),
}));

it.each([
  [true, 'untouched'],
  [false, 'removed'],
])('with a file of that name before: %s, says it is %s', async (replaces, partial) => {
  mockDocFile.mockImplementation(({ op }: { op: string }) =>
    Promise.resolve(op === 'saveOpen' ? { file: 'h1', staged: true, replaces } : { ok: true })
  );
  const host = saveNodeHost('n1', undefined, scope as never);
  const failed: unknown = await host.write().catch((e: unknown) => e);
  expect(failed).toBeInstanceOf(SaveFailed);
  expect((failed as SaveFailed).partial).toBe(partial);
  expect(mockDocFile).toHaveBeenLastCalledWith({ op: 'saveAbort', file: 'h1' });
});
