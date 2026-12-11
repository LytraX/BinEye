import { request } from './vscode-host';

const mockPostMessage = jest.fn();
jest.mock('@utils/system', () => ({
  vscodeApi: { postMessage: (message: unknown) => mockPostMessage(message) },
}));

test('a silent extension host rejects a link resolve after 30 seconds', async () => {
  jest.useFakeTimers();
  try {
    const resolve = request({ op: 'resolve', doc: 'doc', ref: { name: 'file', path: {} } });
    const rejected = expect(resolve).rejects.toMatchObject({ code: 'timeout' });
    expect(mockPostMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'bm', op: 'resolve' })
    );
    jest.advanceTimersByTime(30_000);
    await rejected;
  } finally {
    jest.useRealTimers();
  }
});
