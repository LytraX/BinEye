/** What an export in VS Code leaves of the file it was to replace, when the write fails */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type * as vscode from 'vscode';
import { saveFileHost } from './save-file-host';

const mockInPlace = jest.fn();
jest.mock(
  'vscode',
  () => ({
    workspace: { fs: { writeFile: (...args: unknown[]): unknown => mockInPlace(...args) } },
  }),
  { virtual: true }
);

let dir: string;
let file: vscode.Uri;
const bytes = new Uint8Array(Buffer.from('<svg/>'));
const write = () => saveFileHost({} as vscode.TextDocument).writeFile(file, bytes);
const denied = () => Object.assign(new Error('denied'), { code: 'EACCES' });

beforeEach(() => {
  mockInPlace.mockReset();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'save-file-'));
  file = { scheme: 'file', fsPath: path.join(dir, 'sheet.svg') } as vscode.Uri;
  fs.writeFileSync(file.fsPath, 'before');
});
afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

it('replaces it when whole', async () => {
  await write();
  expect(fs.readFileSync(file.fsPath, 'utf8')).toBe('<svg/>');
  expect(mockInPlace).not.toHaveBeenCalled();
});

it('leaves it as it was when it can’t be replaced', async () => {
  jest.spyOn(fs.promises, 'rename').mockRejectedValue(new Error('no'));
  await expect(write()).rejects.toThrow('no');
  expect(fs.readFileSync(file.fsPath, 'utf8')).toBe('before');
  expect(fs.readdirSync(dir)).toEqual(['sheet.svg']);
  expect(mockInPlace).not.toHaveBeenCalled();
});

it.each([
  ['in a folder that takes no new file', 'file'],
  ['not on this computer', 'vscode-remote-fs'],
])('goes through VS Code %s', async (_, scheme) => {
  file = { ...file, scheme } as vscode.Uri;
  jest.spyOn(fs.promises, 'open').mockRejectedValue(denied());
  await write();
  expect(mockInPlace).toHaveBeenCalledWith(file, bytes);
});
