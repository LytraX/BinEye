/**
 * `saveExportFile` chooses by host (docs/en/architecture/sheets/calculator/EXPORT.md#file-output-per-host)
 * and asks for the file before it builds the export.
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

// jsdom's Blob has no text() or arrayBuffer()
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

if (!Blob.prototype.arrayBuffer) {
  Blob.prototype.arrayBuffer = function (this: Blob) {
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(new Error('Failed to read the Blob'));
      reader.readAsArrayBuffer(this);
    });
  };
}

const PNG_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const png = () => new Blob([new Uint8Array(PNG_BYTES)], { type: 'image/png' });
const svg = () => new Blob(['<svg/>\n'], { type: 'image/svg+xml' });

// The globals each host adds; removed after every test
type HostGlobals = Record<string, unknown>;
const host = globalThis as unknown as HostGlobals;
const HOST_KEYS = [
  'acquireVsCodeApi',
  'bineye',
  'showSaveDialog',
  'writeFile',
  'writeBinaryFile',
  'showSaveFilePicker',
  'showOpenFilePicker',
];

/** The order of the calls the host and the build make */
let calls: string[];

/** A build that records its call and returns `blob` */
function building(blob: Blob) {
  return jest.fn(() => {
    calls.push('build');
    return Promise.resolve(blob);
  });
}

function failingBuild() {
  return jest.fn(() => {
    calls.push('build');
    return Promise.reject(new Error('Nodes are not measured yet; try again'));
  });
}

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
    if (pending) {
      calls.push('download');
      downloads.push({ blob: pending, name: this.download });
    }
    pending = null;
  });
  return downloads;
}

beforeEach(() => {
  calls = [];
});

afterEach(() => {
  for (const key of HOST_KEYS) delete host[key];
  jest.restoreAllMocks();
});

describe('saveExportFile: web', () => {
  /** A picker whose handle records what is written; the file has `file`'s size and time */
  function picker(file: { size: number; lastModified: number } = { size: 0, lastModified: 0 }) {
    const written: unknown[] = [];
    const handle = {
      name: 'sheet.png',
      createWritable: () =>
        Promise.resolve({
          write: (data: unknown) => {
            calls.push('write');
            return Promise.resolve(void written.push(data));
          },
          close: () => Promise.resolve(),
        }),
      getFile: () => Promise.resolve({ name: 'sheet.png', ...file }),
      remove: jest.fn(() => Promise.resolve()),
    };
    host.showOpenFilePicker = jest.fn();
    host.showSaveFilePicker = jest.fn(() => {
      calls.push('pick');
      return Promise.resolve(handle);
    });
    return { picker: host.showSaveFilePicker as jest.Mock, handle, written };
  }

  it('picks the file, then builds, then writes the Blob as is', async () => {
    const { picker: showPicker, written } = picker();
    const { saveExportFile } = await load();
    const blob = png();

    await expect(saveExportFile(building(blob), 'sheet.png', PNG_FILTER)).resolves.toBe('saved');
    expect(calls).toEqual(['pick', 'build', 'write']);
    expect(showPicker).toHaveBeenCalledWith({
      suggestedName: 'sheet.png',
      types: [{ description: 'PNG Image', accept: { 'image/png': ['.png'] } }],
    });
    expect(written).toEqual([blob]);
  });

  it('a cancelled picker is "cancelled", and nothing is built', async () => {
    host.showOpenFilePicker = jest.fn();
    host.showSaveFilePicker = jest.fn(() =>
      Promise.reject(new DOMException('The user aborted a request.', 'AbortError'))
    );
    const { saveExportFile } = await load();
    const build = building(svg());

    await expect(saveExportFile(build, 'sheet.svg', SVG_FILTER)).resolves.toBe('cancelled');
    expect(build).not.toHaveBeenCalled();
  });

  it('other picker errors are thrown, and nothing is built', async () => {
    host.showOpenFilePicker = jest.fn();
    host.showSaveFilePicker = jest.fn(() =>
      Promise.reject(new DOMException('Must be handling a user gesture', 'SecurityError'))
    );
    const { saveExportFile } = await load();
    const build = building(png());

    await expect(saveExportFile(build, 'sheet.png', PNG_FILTER)).rejects.toThrow(
      'Must be handling a user gesture'
    );
    expect(build).not.toHaveBeenCalled();
  });

  it('a failed build after the pick is thrown and removes the empty file the picker made', async () => {
    const { handle, written } = picker({ size: 0, lastModified: Date.now() });
    const { saveExportFile } = await load();

    await expect(saveExportFile(failingBuild(), 'sheet.png', PNG_FILTER)).rejects.toThrow(
      'Nodes are not measured yet'
    );
    expect(calls).toEqual(['pick', 'build']);
    expect(written).toEqual([]);
    expect(handle.remove).toHaveBeenCalledTimes(1);
  });

  it('a failed build keeps an existing file the user chose to overwrite', async () => {
    const old = Date.now() - 60_000;
    const empty = picker({ size: 0, lastModified: old });
    const { saveExportFile } = await load();

    await expect(saveExportFile(failingBuild(), 'sheet.png', PNG_FILTER)).rejects.toThrow();
    expect(empty.handle.remove).not.toHaveBeenCalled();

    const full = picker({ size: 1234, lastModified: Date.now() });
    await expect(saveExportFile(failingBuild(), 'sheet.png', PNG_FILTER)).rejects.toThrow();
    expect(full.handle.remove).not.toHaveBeenCalled();
  });

  it('without the picker, the file is built, then downloaded', async () => {
    const downloads = captureDownloads();
    const { saveExportFile } = await load();
    const blob = png();

    await expect(saveExportFile(building(blob), 'sheet.png', PNG_FILTER)).resolves.toBe('saved');
    expect(calls).toEqual(['build', 'download']);
    expect(downloads).toEqual([{ blob, name: 'sheet.png' }]);
  });

  it('without the picker, a failed build downloads nothing', async () => {
    const downloads = captureDownloads();
    const { saveExportFile } = await load();

    await expect(saveExportFile(failingBuild(), 'sheet.png', PNG_FILTER)).rejects.toThrow();
    expect(downloads).toEqual([]);
  });
});

describe('saveExportFile: VS Code', () => {
  type Answer = (message: Record<string, unknown>) => Record<string, unknown>;

  /**
   * A fake extension: records each request and answers it with `answers[type]` (with its
   * `requestId`), as a window message, the way the webview receives it. Loads save-export with
   * the host listener started, in the same module instance.
   */
  async function vscode(answers: Record<string, Answer>) {
    const posted: Record<string, unknown>[] = [];
    host.acquireVsCodeApi = () => ({
      getState: () => ({}),
      setState: () => undefined,
      postMessage: (message: Record<string, unknown>) => {
        posted.push(message);
        calls.push(String(message.type));
        const answer = answers[String(message.type)];
        if (!answer) return;
        setTimeout(() =>
          window.dispatchEvent(
            new MessageEvent('message', {
              data: { requestId: message.requestId, ...answer(message) },
            })
          )
        );
      },
    });
    let module: SaveExportModule | undefined;
    await jest.isolateModulesAsync(async () => {
      (await import('@services/vscode/host')).startVscodeHost();
      module = await import('./save-export');
    });
    if (!module) throw new Error('save-export did not load');
    return { saveExportFile: module.saveExportFile, posted };
  }

  const picked: Answer = () => ({
    type: 'pickSaveFileResult',
    status: 'picked',
    token: 'token-1',
    name: 'sheet.png',
  });
  const written: Answer = () => ({ type: 'writeSaveFileResult', success: true });

  it('a PNG: the dialog, then the build, then the bytes to the picked token', async () => {
    const downloads = captureDownloads();
    const { saveExportFile, posted } = await vscode({
      pickSaveFile: picked,
      writeSaveFile: written,
    });

    await expect(saveExportFile(building(png()), 'sheet.png', PNG_FILTER)).resolves.toBe('saved');
    expect(calls).toEqual(['ready', 'pickSaveFile', 'build', 'writeSaveFile']);
    expect(posted[1]).toEqual({
      type: 'pickSaveFile',
      requestId: expect.any(String) as string,
      suggestedName: 'sheet.png',
      filter: { name: 'PNG Image', extensions: ['png'] },
    });
    const write = posted[2] as { token: string; bytes: Uint8Array; requestId: string };
    expect(write.token).toBe('token-1');
    expect(write.bytes).toBeInstanceOf(Uint8Array);
    expect(Array.from(write.bytes)).toEqual(PNG_BYTES);
    expect(write.requestId).not.toBe(posted[1].requestId);
    expect(downloads).toEqual([]);
  });

  it('an SVG: its UTF-8 bytes, with the SVG filter', async () => {
    const { saveExportFile, posted } = await vscode({
      pickSaveFile: picked,
      writeSaveFile: written,
    });
    const text = '<svg><text>Δοκιμή</text></svg>\n';

    await expect(
      saveExportFile(building(new Blob([text], { type: 'image/svg+xml' })), 'φύλλο.svg', SVG_FILTER)
    ).resolves.toBe('saved');
    expect(posted[1]).toMatchObject({
      suggestedName: 'φύλλο.svg',
      filter: { name: 'SVG Image', extensions: ['svg'] },
    });
    const { bytes } = posted[2] as { bytes: Uint8Array };
    expect(Buffer.from(bytes).toString('utf8')).toBe(text);
  });

  it('a cancelled dialog is "cancelled", and nothing is built or written', async () => {
    const { saveExportFile } = await vscode({
      pickSaveFile: () => ({ type: 'pickSaveFileResult', status: 'cancelled' }),
      writeSaveFile: written,
    });
    const build = building(png());

    await expect(saveExportFile(build, 'sheet.png', PNG_FILTER)).resolves.toBe('cancelled');
    expect(calls).toEqual(['ready', 'pickSaveFile']);
    expect(build).not.toHaveBeenCalled();
  });

  it('a failed build after the pick is thrown, and nothing is written', async () => {
    const { saveExportFile } = await vscode({ pickSaveFile: picked, writeSaveFile: written });

    await expect(saveExportFile(failingBuild(), 'sheet.png', PNG_FILTER)).rejects.toThrow(
      'Nodes are not measured yet'
    );
    expect(calls).toEqual(['ready', 'pickSaveFile', 'build']);
  });

  it('a failed write is thrown with its error code', async () => {
    const { saveExportFile } = await vscode({
      pickSaveFile: picked,
      writeSaveFile: () => ({
        type: 'writeSaveFileResult',
        success: false,
        error: 'file-write-failed',
      }),
    });

    await expect(saveExportFile(building(png()), 'sheet.png', PNG_FILTER)).rejects.toThrow(
      'file-write-failed'
    );
    expect(calls).toEqual(['ready', 'pickSaveFile', 'build', 'writeSaveFile']);
  });

  it('a failed dialog is thrown before building', async () => {
    const { saveExportFile } = await vscode({
      pickSaveFile: () => ({
        type: 'pickSaveFileResult',
        status: 'failed',
        error: 'invalid-arguments',
      }),
    });
    const build = building(png());

    await expect(saveExportFile(build, 'sheet.png', PNG_FILTER)).rejects.toThrow(
      'invalid-arguments'
    );
    expect(build).not.toHaveBeenCalled();
  });
});

describe('saveExportFile: desktop', () => {
  function desktop(dialog: object, write: object = { success: true }) {
    host.bineye = { backend: { implementation: 'cpp' } };
    const record = (name: string, result: object) =>
      jest.fn(() => {
        calls.push(name);
        return Promise.resolve(result);
      });
    host.showSaveDialog = record('dialog', dialog);
    host.writeFile = record('writeFile', write);
    host.writeBinaryFile = record('writeBinaryFile', write);
    return {
      showSaveDialog: host.showSaveDialog as jest.Mock,
      writeFile: host.writeFile as jest.Mock,
      writeBinaryFile: host.writeBinaryFile as jest.Mock,
    };
  }

  it('an SVG: the dialog, then the build, then writeFile as text', async () => {
    const { showSaveDialog, writeFile } = desktop({ success: true, path: 'C:\\out\\sheet.svg' });
    const { saveExportFile } = await load();

    await expect(saveExportFile(building(svg()), 'sheet.svg', SVG_FILTER)).resolves.toBe('saved');
    expect(calls).toEqual(['dialog', 'build', 'writeFile']);
    expect(showSaveDialog).toHaveBeenCalledWith('sheet.svg', 'SVG Image', '*.svg', 'svg');
    expect(writeFile).toHaveBeenCalledWith('C:\\out\\sheet.svg', '<svg/>\n');
  });

  it('a PNG: the dialog, then the build, then writeBinaryFile with its base64', async () => {
    const { showSaveDialog, writeBinaryFile } = desktop({
      success: true,
      path: 'C:\\Δοκιμή\\φύλλο.png',
    });
    const downloads = captureDownloads();
    const { saveExportFile } = await load();

    await expect(saveExportFile(building(png()), 'sheet.png', PNG_FILTER)).resolves.toBe('saved');
    expect(calls).toEqual(['dialog', 'build', 'writeBinaryFile']);
    expect(showSaveDialog).toHaveBeenCalledWith('sheet.png', 'PNG Image', '*.png', 'png');
    expect(writeBinaryFile).toHaveBeenCalledWith(
      'C:\\Δοκιμή\\φύλλο.png',
      Buffer.from(PNG_BYTES).toString('base64')
    );
    expect(downloads).toEqual([]);
  });

  it('a cancelled dialog is "cancelled", and nothing is built or written', async () => {
    desktop({ success: false, error: 'user-cancelled' });
    const { saveExportFile } = await load();
    const build = building(png());

    await expect(saveExportFile(build, 'sheet.png', PNG_FILTER)).resolves.toBe('cancelled');
    expect(calls).toEqual(['dialog']);
    expect(build).not.toHaveBeenCalled();
  });

  it('a failed build after the dialog is thrown, and nothing is written', async () => {
    desktop({ success: true, path: 'C:\\out\\sheet.png' });
    const { saveExportFile } = await load();

    await expect(saveExportFile(failingBuild(), 'sheet.png', PNG_FILTER)).rejects.toThrow(
      'Nodes are not measured yet'
    );
    expect(calls).toEqual(['dialog', 'build']);
  });

  it('a failed write is thrown', async () => {
    desktop(
      { success: true, path: 'C:\\out\\sheet.svg' },
      { success: false, error: 'file-write-failed' }
    );
    const { saveExportFile } = await load();

    await expect(saveExportFile(building(svg()), 'sheet.svg', SVG_FILTER)).rejects.toThrow(
      'file-write-failed'
    );
  });

  it('other dialog failures are thrown before building', async () => {
    desktop({ success: false, error: 'unsupported-platform' });
    const { saveExportFile } = await load();
    const build = building(svg());

    await expect(saveExportFile(build, 'sheet.svg', SVG_FILTER)).rejects.toThrow(
      'unsupported-platform'
    );
    expect(build).not.toHaveBeenCalled();
  });
});
