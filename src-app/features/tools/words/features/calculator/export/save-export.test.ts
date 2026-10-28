/**
 * `saveExportFile` chooses by host (docs/en/architecture/sheets/calculator/EXPORT.md#file-output-per-host).
 * The host is read when `@utils/system` loads, so each test sets up its host's globals and loads
 * fresh modules.
 */
import type { FileFilter } from '@utils/filesystem';

type SaveExportModule = typeof import('./save-export');

const PNG_FILTER: FileFilter = {
  name: 'PNG Image',
  extensions: ['.png'],
  mimeType: 'image/png',
  defaultExt: '.png',
};
const SVG_FILTER: FileFilter = {
  name: 'SVG Image',
  extensions: ['.svg'],
  mimeType: 'image/svg+xml',
  defaultExt: '.svg',
};

// jsdom's Blob has no text()
if (!Blob.prototype.text) {
  Blob.prototype.text = function (this: Blob) {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(new Error('Failed to read the Blob'));
      reader.readAsText(this);
    });
  };
}

const png = () => new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' });
const svg = () => new Blob(['<svg/>'], { type: 'image/svg+xml' });

// The globals each host adds; removed after every test
type HostGlobals = Record<string, unknown>;
const host = globalThis as unknown as HostGlobals;
const HOST_KEYS = [
  'acquireVsCodeApi',
  'bineye',
  'showSaveDialog',
  'writeFile',
  'showSaveFilePicker',
  'showOpenFilePicker',
];

async function load(): Promise<SaveExportModule> {
  let module: SaveExportModule | undefined;
  await jest.isolateModulesAsync(async () => {
    module = await import('./save-export');
  });
  if (!module) throw new Error('save-export did not load');
  return module;
}

/** Anchor downloads: the Blob given to `URL.createObjectURL` and the file name clicked */
function captureDownloads() {
  const downloads: { blob: Blob; name: string }[] = [];
  let pending: Blob | null = null;
  URL.createObjectURL = jest.fn((blob: Blob) => {
    pending = blob;
    return 'blob:export';
  });
  URL.revokeObjectURL = jest.fn();
  jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement
  ) {
    if (pending) downloads.push({ blob: pending, name: this.download });
    pending = null;
  });
  return downloads;
}

afterEach(() => {
  for (const key of HOST_KEYS) delete host[key];
  jest.restoreAllMocks();
});

describe('saveExportFile: web', () => {
  function pickerReturning(written: unknown[]) {
    const handle = {
      createWritable: () =>
        Promise.resolve({
          write: (data: unknown) => Promise.resolve(void written.push(data)),
          close: () => Promise.resolve(),
        }),
      getFile: () => Promise.resolve({ name: 'sheet.png' }),
    };
    host.showOpenFilePicker = jest.fn();
    host.showSaveFilePicker = jest.fn(() => Promise.resolve(handle));
    return host.showSaveFilePicker as jest.Mock;
  }

  it('writes the Blob as is through the picker, with the format filter', async () => {
    const written: unknown[] = [];
    const picker = pickerReturning(written);
    const { saveExportFile } = await load();
    const blob = png();

    await expect(saveExportFile(blob, 'sheet.png', PNG_FILTER)).resolves.toBe('saved');
    expect(picker).toHaveBeenCalledWith({
      suggestedName: 'sheet.png',
      types: [{ description: 'PNG Image', accept: { 'image/png': ['.png'] } }],
    });
    expect(written).toEqual([blob]);
  });

  it('a cancelled picker is "cancelled", not an error', async () => {
    host.showOpenFilePicker = jest.fn();
    host.showSaveFilePicker = jest.fn(() =>
      Promise.reject(new DOMException('The user aborted a request.', 'AbortError'))
    );
    const { saveExportFile } = await load();

    await expect(saveExportFile(svg(), 'sheet.svg', SVG_FILTER)).resolves.toBe('cancelled');
  });

  it('other picker errors are thrown', async () => {
    host.showOpenFilePicker = jest.fn();
    host.showSaveFilePicker = jest.fn(() =>
      Promise.reject(new DOMException('Must be handling a user gesture', 'SecurityError'))
    );
    const { saveExportFile } = await load();

    await expect(saveExportFile(png(), 'sheet.png', PNG_FILTER)).rejects.toThrow(
      'Must be handling a user gesture'
    );
  });

  it('without the picker, the Blob is downloaded', async () => {
    const downloads = captureDownloads();
    const { saveExportFile } = await load();
    const blob = png();

    await expect(saveExportFile(blob, 'sheet.png', PNG_FILTER)).resolves.toBe('saved');
    expect(downloads).toEqual([{ blob, name: 'sheet.png' }]);
  });
});

describe('saveExportFile: VS Code', () => {
  it('says saving is not supported yet, and saves nothing', async () => {
    host.acquireVsCodeApi = () => ({ postMessage: jest.fn() });
    const downloads = captureDownloads();
    const { saveExportFile, VSCODE_SAVE_UNSUPPORTED } = await load();

    await expect(saveExportFile(png(), 'sheet.png', PNG_FILTER)).rejects.toThrow(
      VSCODE_SAVE_UNSUPPORTED
    );
    expect(VSCODE_SAVE_UNSUPPORTED).toBe('Saving exports is not supported in VS Code yet');
    expect(downloads).toEqual([]);
  });
});

describe('saveExportFile: desktop', () => {
  function desktop(dialog: object, write: object = { success: true }) {
    host.bineye = { backend: { implementation: 'cpp' } };
    host.showSaveDialog = jest.fn(() => Promise.resolve(dialog));
    host.writeFile = jest.fn(() => Promise.resolve(write));
    return {
      showSaveDialog: host.showSaveDialog as jest.Mock,
      writeFile: host.writeFile as jest.Mock,
    };
  }

  it('an SVG goes through showSaveDialog and writeFile, as text', async () => {
    const { showSaveDialog, writeFile } = desktop({ success: true, path: 'C:\\out\\sheet.svg' });
    const { saveExportFile } = await load();

    await expect(saveExportFile(svg(), 'sheet.svg', SVG_FILTER)).resolves.toBe('saved');
    expect(showSaveDialog).toHaveBeenCalledWith('sheet.svg', 'SVG Image', '*.svg', 'svg');
    expect(writeFile).toHaveBeenCalledWith('C:\\out\\sheet.svg', '<svg/>');
  });

  it('a cancelled dialog is "cancelled"', async () => {
    const { writeFile } = desktop({ success: false, error: 'user-cancelled' });
    const { saveExportFile } = await load();

    await expect(saveExportFile(svg(), 'sheet.svg', SVG_FILTER)).resolves.toBe('cancelled');
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('a failed write is thrown', async () => {
    desktop(
      { success: true, path: 'C:\\out\\sheet.svg' },
      { success: false, error: 'file-write-failed' }
    );
    const { saveExportFile } = await load();

    await expect(saveExportFile(svg(), 'sheet.svg', SVG_FILTER)).rejects.toThrow(
      'file-write-failed'
    );
  });

  it('a PNG is still a download (task 29 adds the binary write)', async () => {
    const { showSaveDialog } = desktop({ success: true, path: 'C:\\out\\sheet.png' });
    const downloads = captureDownloads();
    const { saveExportFile } = await load();
    const blob = png();

    await expect(saveExportFile(blob, 'sheet.png', PNG_FILTER)).resolves.toBe('saved');
    expect(showSaveDialog).not.toHaveBeenCalled();
    expect(downloads).toEqual([{ blob, name: 'sheet.png' }]);
  });
});
