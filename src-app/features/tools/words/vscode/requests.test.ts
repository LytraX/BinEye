/**
 * Requests to the VS Code extension (requests.ts), through the host's listener (host.ts) with a
 * fake `acquireVsCodeApi`: answers are matched by `requestId` and type, the dialog waits as long
 * as it takes, a write times out after 60 s, and a protocol mismatch rejects what is pending and
 * everything after it.
 */
import { VSCODE_PROTOCOL_VERSION } from '@shared/tools/words/vscode/protocol';

interface Modules {
  host: typeof import('@services/vscode/host');
  requests: typeof import('./requests');
}

async function freshModules(): Promise<Modules> {
  let modules: Modules | undefined;
  await jest.isolateModulesAsync(async () => {
    modules = { host: await import('@services/vscode/host'), requests: await import('./requests') };
  });
  if (!modules) throw new Error('modules did not load');
  return modules;
}

/** Install VS Code, start the host and return what the app posts */
async function start() {
  const postMessage = jest.fn();
  (globalThis as Record<string, unknown>).acquireVsCodeApi = () => ({
    postMessage,
    getState: () => ({}),
    setState: () => undefined,
  });
  const modules = await freshModules();
  modules.host.startVscodeHost();
  return { ...modules, postMessage };
}

/** What the extension posts arrives as a window message event */
function fromExtension(data: unknown) {
  window.dispatchEvent(new MessageEvent('message', { data }));
}

/** The last request the app posted */
function lastRequest(postMessage: jest.Mock): { type: string; requestId: string } {
  const calls = postMessage.mock.calls;
  return calls[calls.length - 1][0] as { type: string; requestId: string };
}

const PNG = { name: 'PNG Image', extensions: ['png'] };

/** Settle pending promises */
const flush = () => Promise.resolve();

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  delete (globalThis as Record<string, unknown>).acquireVsCodeApi;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('VS Code requests', () => {
  it('posts pickSaveFile with a requestId and resolves to the answer with it', async () => {
    const { requests, postMessage } = await start();

    const picked = requests.requestPickSaveFile('Calculator A.png', PNG);
    const request = lastRequest(postMessage);
    expect(request).toEqual({
      type: 'pickSaveFile',
      requestId: expect.any(String) as string,
      suggestedName: 'Calculator A.png',
      filter: PNG,
    });

    const answer = {
      type: 'pickSaveFileResult',
      requestId: request.requestId,
      status: 'picked',
      token: 'tok',
      name: 'Calculator A.png',
    };
    fromExtension(answer);
    await expect(picked).resolves.toEqual(answer);
  });

  it('a cancelled dialog resolves to "cancelled"', async () => {
    const { requests, postMessage } = await start();

    const picked = requests.requestPickSaveFile('a.svg', PNG);
    const { requestId } = lastRequest(postMessage);
    fromExtension({ type: 'pickSaveFileResult', requestId, status: 'cancelled' });
    await expect(picked).resolves.toMatchObject({ status: 'cancelled' });
  });

  it('answers are matched by requestId, in any order; others are ignored', async () => {
    const { requests, postMessage } = await start();

    const first = requests.requestPickSaveFile('a.png', PNG);
    const firstId = lastRequest(postMessage).requestId;
    const second = requests.requestPickSaveFile('b.png', PNG);
    const secondId = lastRequest(postMessage).requestId;
    expect(secondId).not.toBe(firstId);

    const settled: string[] = [];
    void first.then(() => settled.push('first'));
    void second.then(() => settled.push('second'));

    // Unknown requestId, wrong type for the id, malformed: nothing settles
    fromExtension({ type: 'pickSaveFileResult', requestId: 'nope', status: 'cancelled' });
    fromExtension({ type: 'writeSaveFileResult', requestId: firstId, success: true });
    fromExtension({ type: 'pickSaveFileResult', requestId: firstId, status: 'picked' });
    await flush();
    expect(settled).toEqual([]);

    fromExtension({ type: 'pickSaveFileResult', requestId: secondId, status: 'cancelled' });
    await flush();
    expect(settled).toEqual(['second']);

    fromExtension({ type: 'pickSaveFileResult', requestId: firstId, status: 'cancelled' });
    await flush();
    expect(settled).toEqual(['second', 'first']);

    // A second answer to the same request changes nothing
    fromExtension({ type: 'pickSaveFileResult', requestId: firstId, status: 'cancelled' });
    await expect(first).resolves.toMatchObject({ status: 'cancelled' });
  });

  it('the dialog has no timeout', async () => {
    const { requests, postMessage } = await start();

    const picked = requests.requestPickSaveFile('a.png', PNG);
    const { requestId } = lastRequest(postMessage);
    let settled = false;
    picked.then(
      () => (settled = true),
      () => (settled = true)
    );

    jest.advanceTimersByTime(60 * 60_000);
    await flush();
    expect(settled).toBe(false);

    fromExtension({ type: 'pickSaveFileResult', requestId, status: 'cancelled' });
    await expect(picked).resolves.toMatchObject({ status: 'cancelled' });
  });

  it('posts writeSaveFile with the bytes as they are, and resolves to the answer', async () => {
    const { requests, postMessage } = await start();
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

    const written = requests.requestWriteSaveFile('tok', bytes);
    const request = lastRequest(postMessage) as unknown as { bytes: Uint8Array; token: string };
    expect(request).toMatchObject({ type: 'writeSaveFile', token: 'tok' });
    expect(request.bytes).toBe(bytes);

    fromExtension({
      type: 'writeSaveFileResult',
      requestId: lastRequest(postMessage).requestId,
      success: false,
      error: 'file-write-failed',
    });
    await expect(written).resolves.toMatchObject({ success: false, error: 'file-write-failed' });
  });

  it('a write times out after 60 s, and a late answer is ignored', async () => {
    const { requests, postMessage } = await start();

    const written = requests.requestWriteSaveFile('tok', new Uint8Array([1]));
    const { requestId } = lastRequest(postMessage);
    const failed = expect(written).rejects.toThrow('The extension did not answer in 60 s');

    jest.advanceTimersByTime(requests.WRITE_TIMEOUT_MS - 1);
    await flush();
    let settled = false;
    written.catch(() => (settled = true));
    await flush();
    expect(settled).toBe(false);

    jest.advanceTimersByTime(1);
    await failed;
    expect(requests.WRITE_TIMEOUT_MS).toBe(60_000);

    // Too late: ignored
    expect(() =>
      fromExtension({ type: 'writeSaveFileResult', requestId, success: true })
    ).not.toThrow();
  });

  it('an answer in time clears the timeout', async () => {
    const { requests, postMessage } = await start();

    const written = requests.requestWriteSaveFile('tok', new Uint8Array([1]));
    fromExtension({
      type: 'writeSaveFileResult',
      requestId: lastRequest(postMessage).requestId,
      success: true,
    });
    await expect(written).resolves.toMatchObject({ success: true });
    expect(jest.getTimerCount()).toBe(0);
  });

  it('a protocol mismatch rejects the pending requests and every later one', async () => {
    const { requests, host, postMessage } = await start();

    const picked = requests.requestPickSaveFile('a.png', PNG);
    const written = requests.requestWriteSaveFile('tok', new Uint8Array([1]));
    const posted = postMessage.mock.calls.length;

    fromExtension({ type: 'protocolMismatch', protocol: VSCODE_PROTOCOL_VERSION + 1 });

    const state = host.useVscodeHostStore.getState();
    expect(state.status).toBe('error');
    const message = state.status === 'error' ? state.message : '';
    await expect(picked).rejects.toThrow(message);
    await expect(written).rejects.toThrow(message);
    expect(jest.getTimerCount()).toBe(0);

    await expect(requests.requestPickSaveFile('b.png', PNG)).rejects.toThrow(message);
    expect(postMessage.mock.calls.length).toBe(posted);
  });
});
