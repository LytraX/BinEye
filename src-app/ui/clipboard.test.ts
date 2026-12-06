import { useClipboardRefusal, writeClipboard, writeTextClipboard } from './clipboard';

const textWrite = jest.fn<Promise<void>, [string]>();
function ClipboardItemStub() {
  return undefined;
}
beforeEach(() => {
  useClipboardRefusal.setState({ text: false, image: false });
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: textWrite, write: jest.fn() },
  });
  Object.defineProperty(window, 'ClipboardItem', { configurable: true, value: ClipboardItemStub });
  jest.spyOn(document, 'hasFocus').mockReturnValue(true);
  textWrite.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'clipboard');
  Reflect.deleteProperty(window, 'ClipboardItem');
});

it('shares a refusal among text writers while leaving image available', async () => {
  textWrite.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'));
  await expect(writeTextClipboard('first')).resolves.toBe('refused');
  await expect(writeTextClipboard('second')).resolves.toBe('refused');
  expect(textWrite).toHaveBeenCalledTimes(1);
  await expect(writeClipboard('image', () => Promise.resolve())).resolves.toBeUndefined();
});

it('asks for a fresh gesture when the write loses focus', async () => {
  textWrite.mockRejectedValueOnce(new DOMException('Document is not focused', 'NotAllowedError'));
  await expect(writeTextClipboard('first')).resolves.toBe('retry');
  await expect(writeTextClipboard('second')).resolves.toBe('copied');
});

it('keeps a payload failure distinct from a browser refusal', async () => {
  const readError = new Error('Value changed');
  const payload = Promise.reject(readError);
  const denied = new DOMException('Denied', 'NotAllowedError');
  await expect(writeClipboard('text', () => Promise.reject(denied), payload)).rejects.toBe(
    readError
  );
  expect(useClipboardRefusal.getState().text).toBe(false);
});
