import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { checkLinksAfterRun, embed, focusCheck } from './links';
import { EMBED_CONFIRM_BYTES, EMBED_HARD_MAX_BYTES } from './embed-limits';
import * as vs from './vscode-host';
import * as web from './web-storage';

const mockEmbedFile = jest.fn((id: string, file: string, name: string, size: number) => ({
  ref: { id, kind: 'file', kindVersion: 1, mode: 'embedded', name, size, entry: id },
  state: 'ready',
  value: { file },
  size,
}));
jest.mock('./document', () => ({
  documents: { host: 'vscode', docId: 'test-doc', embedFile: mockEmbedFile },
}));
jest.mock('./vscode-host', () => ({ ...jest.requireActual('./vscode-host'), request: jest.fn() }));
jest.mock('./web-storage', () => ({
  ...jest.requireActual('./web-storage'),
  getLinkHandle: jest.fn(),
}));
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
  mockEmbedFile.mockClear();
  useSourceStore.getState().reset();
  addLink('ready', 'ready');
  addLink('missing', 'missing');
});

test('a resolve timeout leaves the link missing and records the reason', async () => {
  request.mockImplementation(req =>
    req.op === 'stat'
      ? Promise.resolve({ exists: true, size })
      : Promise.reject(new vs.VscodeHostError('timeout'))
  );
  await focusCheck();
  expect(useSourceStore.getState().sources.missing).toMatchObject({
    state: 'missing',
    detail: 'resolveTimeout',
    value: null,
  });
});

test.each([
  ['NotFoundError', 'missing', null],
  ['NotAllowedError', 'ready', { file: 'ready' }],
])('on the web a file whose reading fails with %s is %s', async (name, state, value) => {
  const { documents } = await import('./document');
  const host = jest.replaceProperty(documents, 'host', 'web');
  const getFile = () => Promise.reject(new DOMException('', name));
  jest.mocked(web.getLinkHandle).mockResolvedValue({
    handle: { getFile } as unknown as FileSystemFileHandle,
    known: true,
  });
  try {
    await checkLinksAfterRun();
  } finally {
    host.restore();
  }
  expect(useSourceStore.getState().sources.ready).toMatchObject({ state, value });
});

test.each([
  [EMBED_CONFIRM_BYTES, false, false, true],
  [EMBED_CONFIRM_BYTES + 1, false, true, false],
  [EMBED_CONFIRM_BYTES + 1, true, true, true],
  [EMBED_HARD_MAX_BYTES, true, true, true],
  [EMBED_HARD_MAX_BYTES + 1, true, false, false],
])('embedding %i bytes with approval %s', async (size, approved, asked, embedded) => {
  const store = useSourceStore.getState();
  store.patch('ready', { size });
  const confirm = jest.fn(() => Promise.resolve(approved));
  await embed('ready', confirm);
  expect(confirm).toHaveBeenCalledTimes(asked ? 1 : 0);
  if (asked) expect(confirm).toHaveBeenCalledWith(size);
  expect(mockEmbedFile).toHaveBeenCalledTimes(embedded ? 1 : 0);
  expect(useSourceStore.getState().sources.ready.ref).toMatchObject({
    mode: embedded ? 'embedded' : 'linked',
  });
});

test('focus shares an after-run stat pass and also retries missing links', async () => {
  request.mockImplementation(req =>
    Promise.resolve(req.op === 'stat' ? { exists: true, size } : { state: 'missing' })
  );
  await Promise.all([checkLinksAfterRun(), focusCheck(), focusCheck(), checkLinksAfterRun()]);
  expect(request.mock.calls.map(([r]) => r.op)).toEqual(['stat', 'resolve']);
});

test('an after-run stat completes while the focus resolve is waiting', async () => {
  let resolveLink!: (reply: Record<string, unknown>) => void;
  const linkReply = new Promise<Record<string, unknown>>(resolve => {
    resolveLink = resolve;
  });
  let resolving!: () => void;
  const started = new Promise<void>(resolve => {
    resolving = resolve;
  });
  request.mockImplementation(req => {
    if (req.op === 'stat') return Promise.resolve({ exists: true, size });
    resolving();
    return linkReply;
  });
  const focus = focusCheck();
  await started;
  let checked = false;
  const afterRun = checkLinksAfterRun().then(() => {
    checked = true;
  });
  try {
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(checked).toBe(true);
    expect(request.mock.calls.map(([r]) => r.op)).toEqual(['stat', 'resolve', 'stat']);
  } finally {
    resolveLink({ state: 'missing' });
    await Promise.all([focus, afterRun]);
  }
});
