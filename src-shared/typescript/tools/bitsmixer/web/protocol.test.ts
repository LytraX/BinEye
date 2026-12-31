import {
  BM_WORKER_PROTOCOL,
  checkToWorker,
  fileStamp,
  idOf,
  MAX_STRETCH,
  WORKER_MAX_PIECE,
} from './protocol';

const hello = {
  t: 'hello',
  id: 1,
  protocol: BM_WORKER_PROTOCOL,
  budget: 448 << 20,
  spillLimit: 8 * 2 ** 30,
  glue: 'https://example.test/bm-engine.mjs',
  wasm: new ArrayBuffer(16),
};

const request = { t: 'request', id: 7, node: 'aes', offset: 0, length: 65536 };
const write = { t: 'write', id: 8, node: 'aes', offset: 0, length: MAX_STRETCH, file: 'f1', at: 0 };

describe('the worker protocol: checkToWorker', () => {
  it('takes well-formed messages', () => {
    expect(checkToWorker(hello)).toBeNull();
    expect(checkToWorker({ ...hello, test: true })).toBeNull();
    expect(checkToWorker(request)).toBeNull();
    expect(checkToWorker({ ...request, port: 'out', priority: -3, pin: true })).toBeNull();
    expect(checkToWorker({ ...request, length: WORKER_MAX_PIECE })).toBeNull();
    expect(checkToWorker({ ...request, offset: 2 ** 53 - 1 - 65536 })).toBeNull();
    expect(checkToWorker(write)).toBeNull();
    expect(checkToWorker({ t: 'secrets', id: 9, cmd: { cmd: 'secretsOpen' } })).toBeNull();
    expect(checkToWorker({ ...write, port: 'out', priority: 1, length: 0, last: true })).toBeNull();
    expect(checkToWorker({ t: 'command', id: 2, cmd: { cmd: 'stats' } })).toBeNull();
    expect(checkToWorker({ t: 'cancel', id: 3, rid: 7 })).toBeNull();
    expect(checkToWorker({ t: 'file', id: 4, file: 'f1', source: new Blob(['x']) })).toBeNull();
    expect(
      checkToWorker({ t: 'file', id: 4, file: 'f1', opfsPath: ['a', 'input.b64'] })
    ).toBeNull();
    expect(
      checkToWorker({ t: 'file', id: 4, file: 'f2', opfsPath: ['a', 'export-1'], saveTarget: true })
    ).toBeNull();
    expect(checkToWorker({ t: 'test', id: 5, test: 'stall', ms: 100 })).toBeNull();
    expect(checkToWorker({ t: 'bye', id: 6 })).toBeNull();
  });

  it.each([
    ['not an object', 'x'],
    ['null', null],
    ['an array', [1, 2]],
    ['no type', { id: 1 }],
    ['no id', { t: 'bye' }],
    ['a zero id', { t: 'bye', id: 0 }],
    ['an id past 2^53', { t: 'bye', id: 2 ** 53 + 2 }],
    ['a fractional id', { t: 'bye', id: 1.5 }],
    ['an unknown type', { t: 'nope', id: 1 }],
    ['a budget over 512 MiB', { ...hello, budget: 1024 << 20 }],
    ['a budget under 1 MiB', { ...hello, budget: 1000 }],
    ['no wasm bytes', { ...hello, wasm: 'bytes' }],
    ['no glue', { ...hello, glue: '' }],
    ['a negative offset', { ...request, offset: -1 }],
    ['an offset past 2^53', { ...request, offset: 2 ** 60 }],
    ['a fractional offset', { ...request, offset: 1.5 }],
    ['a zero length', { ...request, length: 0 }],
    ['a length over 4 MiB', { ...request, length: WORKER_MAX_PIECE + 1 }],
    ['offset + length past 2^53', { ...request, offset: 2 ** 53 - 5 }],
    ['a node that is not a string', { ...request, node: 5 }],
    ['an empty node', { ...request, node: '' }],
    ['a port that is not a string', { ...request, port: 7 }],
    ['a priority that is not an integer', { ...request, priority: 'x' }],
    ['a pin that is not a bool', { ...request, pin: 'yes' }],
    ['secrets without a command', { t: 'secrets', id: 9 }],
    ['a write over 64 MiB', { ...write, length: MAX_STRETCH + 1 }],
    ['a write past 2^53 of the value', { ...write, offset: 2 ** 53 - 5 }],
    ['a write past 2^53 of the file', { ...write, at: 2 ** 53 - 5 }],
    ['a write without its place', { ...write, at: undefined }],
    ['a write into a path', { ...write, file: '../a' }],
    ['a write of no node', { ...write, node: undefined }],
    ['a write with a port that is not a string', { ...write, port: 7 }],
    ['a write with a priority that is not an integer', { ...write, priority: 1.5 }],
    ['a write whose end is not a bool', { ...write, last: 1 }],
    ['a command that is not an object', { t: 'command', id: 1, cmd: 'load' }],
    ['a command without a name', { t: 'command', id: 1, cmd: { cmd: 7 } }],
    ['a cancel without a rid', { t: 'cancel', id: 1, rid: -1 }],
    [
      'a file id with a path in it',
      { t: 'file', id: 1, file: '../etc/passwd', source: new Blob() },
    ],
    ['a file that is a path', { t: 'file', id: 1, file: 'f1', source: 'C:\\Windows\\win.ini' }],
    ['an OPFS path with ..', { t: 'file', id: 1, file: 'f1', opfsPath: ['..', 'x'] }],
    ['an OPFS path with a slash', { t: 'file', id: 1, file: 'f1', opfsPath: ['a/b'] }],
    ['an empty OPFS path', { t: 'file', id: 1, file: 'f1', opfsPath: [] }],
    [
      'an OPFS path and a source',
      { t: 'file', id: 1, file: 'f1', opfsPath: ['a'], source: new Blob() },
    ],
    [
      'a save target that is not a bool',
      { t: 'file', id: 1, file: 'f1', opfsPath: ['a'], saveTarget: 1 },
    ],
    [
      'a picked File as a save target',
      { t: 'file', id: 1, file: 'f1', source: new Blob(), saveTarget: true },
    ],
    ['an unknown test', { t: 'test', id: 1, test: 'nope' }],
    ['a stall past a minute', { t: 'test', id: 1, test: 'stall', ms: 120000 }],
  ])('refuses %s', (_name, m) => {
    expect(typeof checkToWorker(m)).toBe('string');
  });

  it('gives the id a refusal can be answered with, or 0', () => {
    expect(idOf({ id: 9 })).toBe(9);
    expect(idOf({ id: -1 })).toBe(0);
    expect(idOf('x')).toBe(0);
    expect(idOf(null)).toBe(0);
  });
});

describe('fileStamp', () => {
  it('is the name, the size and the last-modified time', () => {
    expect(fileStamp({ name: 'a.bin', size: 10, lastModified: 123 })).toBe('a.bin|10|123');
  });
});
