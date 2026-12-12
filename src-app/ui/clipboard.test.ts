import { useClipboardRefusal, writeClipboard, writeTextClipboard } from './clipboard';

const textWrite = jest.fn<Promise<void>, [string]>();
const exec = jest.fn<boolean, [string]>();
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
  exec.mockReset().mockReturnValue(false);
  Object.defineProperty(document, 'execCommand', { configurable: true, value: exec });
});
afterEach(() => {
  jest.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'clipboard');
  Reflect.deleteProperty(window, 'ClipboardItem');
  Reflect.deleteProperty(document, 'execCommand');
});

it('keeps a permissions-policy refusal without falling back to the legacy command', async () => {
  Object.defineProperty(document, 'permissionsPolicy', {
    configurable: true,
    value: { allowsFeature: () => false },
  });
  try {
    await expect(writeTextClipboard(Promise.resolve('tree'))).resolves.toBe('refused');
    await expect(writeTextClipboard('number')).resolves.toBe('refused');
    await expect(writeTextClipboard('other')).resolves.toBe('refused');
    expect(textWrite).not.toHaveBeenCalled();
    expect(exec).not.toHaveBeenCalled();
  } finally {
    Reflect.deleteProperty(document, 'permissionsPolicy');
  }
});

it('uses the legacy command immediately when the browser Clipboard API is absent', async () => {
  Reflect.deleteProperty(navigator, 'clipboard');
  exec.mockImplementation(() => {
    expect(document.activeElement).toHaveValue('number');
    return true;
  });
  const button = document.createElement('button');
  document.body.append(button);
  button.focus();
  const result = writeTextClipboard('number');
  expect(exec).toHaveBeenCalledTimes(1);
  expect(exec).toHaveBeenCalledWith('copy');
  expect(button).toHaveFocus();
  button.remove();
  await expect(result).resolves.toBe('copied');
});

it('uses the legacy command after a transient browser failure and keeps the clipboard available', async () => {
  textWrite.mockRejectedValueOnce(new DOMException('Write unavailable', 'NotSupportedError'));
  exec.mockReturnValueOnce(true);
  await expect(writeTextClipboard('first')).resolves.toBe('copied');
  expect(exec).toHaveBeenCalledTimes(1);
  await expect(writeTextClipboard('second')).resolves.toBe('copied');
  expect(useClipboardRefusal.getState().text).toBe(false);
});

it('shares a refusal among text writers while leaving image available', async () => {
  textWrite.mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'));
  await expect(writeTextClipboard('first')).resolves.toBe('refused');
  await expect(writeTextClipboard('second')).resolves.toBe('refused');
  expect(textWrite).toHaveBeenCalledTimes(1);
  expect(exec).not.toHaveBeenCalled();
  await expect(writeClipboard('image', () => Promise.resolve())).resolves.toBeUndefined();
});

it('asks for a fresh gesture when the write loses focus', async () => {
  textWrite.mockRejectedValueOnce(new DOMException('Document is not focused', 'NotAllowedError'));
  await expect(writeTextClipboard('first')).resolves.toBe('retry');
  await expect(writeTextClipboard('second')).resolves.toBe('copied');
});

it('tells a refusal of another window, whose errors are its own class', async () => {
  const frame = document.createElement('iframe');
  document.body.append(frame);
  const Other = (frame.contentWindow as unknown as typeof globalThis).DOMException;
  const denied = new Other('Document is not focused', 'NotAllowedError');
  expect(denied).not.toBeInstanceOf(DOMException);
  textWrite.mockRejectedValueOnce(denied);
  await expect(writeTextClipboard('first')).resolves.toBe('retry');
  frame.remove();
});

it('reports failure when promise clipboard items are unavailable and the legacy command fails', async () => {
  Reflect.deleteProperty(window, 'ClipboardItem');
  await expect(writeTextClipboard(Promise.resolve('tree'))).resolves.toBe('failed');
  expect(exec).toHaveBeenCalledWith('copy');
  expect(useClipboardRefusal.getState().text).toBe(false);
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
