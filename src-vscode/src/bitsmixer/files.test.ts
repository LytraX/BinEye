/** What a save that can't be written says, and what it leaves. */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { writeAtomically } from './files';

let dir: string;
let target: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-files-'));
  target = path.join(dir, 'sheet.bitsmixer.bineye');
  fs.writeFileSync(target, 'before');
});
const { platform } = process;
afterEach(() => {
  Object.defineProperty(process, 'platform', { value: platform });
  jest.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const failure = (code: string) => Object.assign(new Error(`${code}: the system's own`), { code });
const save = (
  fill = (write: (at: number, bytes: Uint8Array) => Promise<void>) => write(0, new Uint8Array(3))
) => writeAtomically(target, 3, fill);
const asBefore = () => {
  expect(fs.readFileSync(target, 'utf8')).toBe('before');
  expect(fs.readdirSync(dir)).toEqual([path.basename(target)]);
};

it.each([
  ['EACCES', 'folder-read-only', 'This folder is read-only'],
  ['EROFS', 'folder-read-only', 'This folder is read-only'],
  ['ENOSPC', 'disk-full', 'The disk is full'],
])('a folder that takes no new file: %s', async (system, code, message) => {
  jest.spyOn(fs.promises, 'open').mockRejectedValue(failure(system));
  await expect(save()).rejects.toMatchObject({ code, message });
  asBefore();
});

it('a disk that fills while it is written', async () => {
  await expect(save(() => Promise.reject(failure('ENOSPC')))).rejects.toMatchObject({
    code: 'disk-full',
    message: 'The disk is full',
  });
  asBefore();
});

it('a read-only file', async () => {
  jest.spyOn(fs.promises, 'rename').mockRejectedValue(failure('EPERM'));
  jest.spyOn(fs.promises, 'access').mockRejectedValue(failure('EPERM'));
  await expect(save()).rejects.toMatchObject({
    code: 'file-read-only',
    message: 'This file is read-only',
  });
  asBefore();
});

const onPosix = process.platform === 'win32' ? it.skip : it;

onPosix('a file keeps its permissions, and a link stays one', async () => {
  const link = path.join(dir, 'link.bineye');
  fs.symlinkSync(target, link);
  fs.chmodSync(target, 0o640);
  await writeAtomically(link, 3, write => write(0, Buffer.from('new')));
  expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
  expect(fs.readFileSync(target, 'utf8')).toBe('new');
  expect(fs.statSync(target).mode & 0o777).toBe(0o640);
  expect(fs.readdirSync(dir)).toHaveLength(2);
});

it('a place where no mode can be set', async () => {
  Object.defineProperty(process, 'platform', { value: 'linux' });
  const open = fs.promises.open;
  const chmod = jest.fn().mockRejectedValue(failure('ENOTSUP'));
  jest
    .spyOn(fs.promises, 'open')
    .mockImplementation(async (...args) => Object.assign(await open(...args), { chmod }));
  await save();
  expect(chmod).toHaveBeenCalled();
  expect(fs.readFileSync(target)).toEqual(Buffer.alloc(3));
});

it('any other error keeps its own words', async () => {
  jest.spyOn(fs.promises, 'rename').mockRejectedValue(failure('EIO'));
  await expect(save()).rejects.toMatchObject({ code: 'EIO' });
  asBefore();
});
