import { base64FromDataUrl, blobToBase64, FileSystemAdapter } from './filesystem';

const mockHost = { isCppBackend: false };
jest.mock('./system', () => ({
  ...jest.requireActual<object>('./system'),
  get isCppBackend() {
    return mockHost.isCppBackend;
  },
}));
const mockSayLeft = jest.fn();
jest.mock('./save-left', () => ({ sayLeftBeside: (path: string) => mockSayLeft(path) }));

describe('saving on the desktop', () => {
  const file = { name: 'a.words.bineye', path: 'C:/x/a.words.bineye' };
  const left = 'C:/x/a.words.bineye.42.tmp';
  beforeEach(() => (mockHost.isCppBackend = true));
  afterEach(() => {
    mockHost.isCppBackend = false;
    Reflect.deleteProperty(window, 'writeFile');
  });

  it.each([
    ['a file left beside the saved one', { success: true, path: left }, [[left]]],
    ['nothing when none was', { success: true }, []],
    ['nothing more when the save failed', { success: false, path: left }, []],
  ])('says %s', async (_, answer, said) => {
    window.writeFile = () => Promise.resolve(answer);
    mockSayLeft.mockClear();
    await new FileSystemAdapter().saveFile('{}', file, file.name);
    expect(mockSayLeft.mock.calls).toEqual(said);
  });
});

const fileWith = (text: string, lastModified = 1) =>
  new File([text], 'a.words.bineye', { lastModified });

describe('saving to a file opened in Chrome or Edge', () => {
  const pickers = { showOpenFilePicker: jest.fn(), showSaveFilePicker: jest.fn() };
  const save = (
    permission: PermissionState,
    { holds = '{}', close = jest.fn(), picked = false, isOwn = false } = {}
  ) => {
    const write = jest.fn();
    const remove = jest.fn(() => Promise.resolve());
    const handle = {
      requestPermission: () => Promise.resolve(permission),
      createWritable: () => Promise.resolve({ write, close }),
      getFile: () => Promise.resolve(fileWith(holds)),
      remove,
      isSameEntry: () => Promise.resolve(isOwn),
    } as unknown as FileSystemFileHandle;
    pickers.showSaveFilePicker.mockResolvedValue(handle);
    const file = { name: 'a.words.bineye', handle };
    return {
      write,
      remove,
      result: new FileSystemAdapter().saveFile(
        '{}',
        picked ? undefined : file,
        file.name,
        undefined,
        file
      ),
    };
  };

  beforeEach(() => void Object.assign(window, pickers));
  afterEach(() => {
    for (const name of Object.keys(pickers)) Reflect.deleteProperty(window, name);
  });

  it('writes to it and asks for no place', async () => {
    const { write, result } = save('granted');
    await expect(result).resolves.toMatchObject({ success: true });
    expect(write).toHaveBeenCalledWith('{}');
    expect(pickers.showSaveFilePicker).not.toHaveBeenCalled();
  });

  it('writes nothing when the user does not let the page change the file', async () => {
    const { write, result } = save('denied');
    await expect(result).resolves.toEqual({ success: false, error: 'user-cancelled' });
    expect(write).not.toHaveBeenCalled();
  });

  it.each([
    ['removes the file the browser had emptied', '', true, false, 1],
    ['leaves a file that holds bytes', '{}', true, false, 0],
    ['leaves the document’s own file, chosen again', '', true, true, 0],
    ['leaves the document’s own file at the next Save', '', false, false, 0],
  ])('a write that fails: %s', async (_, holds, picked, isOwn, times) => {
    const said = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const close = jest.fn().mockRejectedValue(new Error('no room'));
    const { remove, result } = save('granted', { holds, close, picked, isOwn });
    const isLeftEmpty = !holds && !times;
    if (isLeftEmpty) expect(await result).toEqual({ success: false, error: 'own-file-emptied' });
    else await expect(result).rejects.toThrow('no room');
    expect(remove).toHaveBeenCalledTimes(times);
    said.mockRestore();
  });
});

describe('base64FromDataUrl', () => {
  it('returns the data after the comma', () => {
    expect(base64FromDataUrl('data:image/png;base64,iVBORw0KGgo=')).toBe('iVBORw0KGgo=');
  });

  it('keeps the data whole when it is empty or long', () => {
    expect(base64FromDataUrl('data:application/octet-stream;base64,')).toBe('');
    const long = 'A'.repeat(4 * 100_000);
    expect(base64FromDataUrl(`data:image/png;base64,${long}`)).toBe(long);
  });

  it('accepts a media type with parameters', () => {
    expect(base64FromDataUrl('data:image/svg+xml;charset=utf-8;base64,PHN2Zy8+')).toBe('PHN2Zy8+');
  });

  it('rejects a URL that is not base64 data', () => {
    expect(() => base64FromDataUrl('data:text/plain,hello')).toThrow('Not a base64 data URL');
    expect(() => base64FromDataUrl('blob:http://localhost/1')).toThrow('Not a base64 data URL');
    expect(() => base64FromDataUrl('iVBORw0KGgo=')).toThrow('Not a base64 data URL');
  });
});

describe('blobToBase64', () => {
  it('reads a Blob as standard base64', async () => {
    const bytes = new Uint8Array([0, 1, 2, 0xfb, 0xff, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
    const blob = new Blob([bytes], { type: 'image/png' });

    await expect(blobToBase64(blob)).resolves.toBe(Buffer.from(bytes).toString('base64'));
  });

  it('reads a Blob without a type', async () => {
    await expect(blobToBase64(new Blob(['Δ\n']))).resolves.toBe(
      Buffer.from('Δ\n', 'utf8').toString('base64')
    );
  });
});
