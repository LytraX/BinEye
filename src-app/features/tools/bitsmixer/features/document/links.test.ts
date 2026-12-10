import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { checkLinksAfterRun, focusCheck } from './links';
import * as vs from './vscode-host';

jest.mock('./document', () => ({ documents: { host: 'vscode', docId: 'test-doc' } }));
jest.mock('./vscode-host', () => ({ request: jest.fn() }));
jest.mock('@/bitsmixer/engine/runtime', () => ({ runtime: {} }));

const request = jest.mocked(vs.request);
const size = 20 << 20;

function addLink(id: string, state: 'ready' | 'missing') {
  useSourceStore.getState().put(id, {
    ref: {
      id,
      kind: 'file',
      kindVersion: 1,
      mode: 'linked',
      name: id + '.zip',
      follow: 'snapshot',
      fingerprint: { size, mtime: null, quick: null, content: null },
    },
    resolvedPath: '/files/' + id + '.zip',
    state,
    size,
    value: state === 'ready' ? { file: id } : null,
  });
}

beforeEach(() => {
  request.mockReset();
  useSourceStore.getState().reset();
  addLink('ready', 'ready');
  addLink('missing', 'missing');
});

test('focus shares an after-run stat pass and also retries missing links', async () => {
  request.mockImplementation(req =>
    Promise.resolve(req.op === 'stat' ? { exists: true, size } : { state: 'missing' })
  );
  await Promise.all([checkLinksAfterRun(), focusCheck(), focusCheck(), checkLinksAfterRun()]);
  expect(request.mock.calls.map(([r]) => r.op)).toEqual(['stat', 'resolve']);
});
