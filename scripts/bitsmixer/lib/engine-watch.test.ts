/** @jest-environment node */
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { GENERATOR_DIR, SOURCE_DIRS, SOURCE_FILES, STAMP_FILE } from './engine-stamp';
import { watchEngine } from './engine-watch';

const repo = path.resolve('/repo');
const dir = path.join(repo, 'build', 'bm-wasm');

function setup(staleAtStart = false) {
  const events = new EventEmitter();
  const added: string[] = [];
  const log: string[] = [];
  let stale: string | null = null;
  const server = {
    watcher: {
      add: (p: string | readonly string[]) => added.push(...(typeof p === 'string' ? [p] : p)),
      on: (e: string, l: (f: string) => void) => events.on(e, l),
    },
    reload: () => log.push('reload'),
    info: (m: string) => log.push(`info: ${m}`),
    warn: (m: string) => log.push(`warn: ${m}`),
  };
  const stop = watchEngine(server, {
    stamp: path.join(dir, STAMP_FILE),
    sourceDirs: [...SOURCE_DIRS, GENERATOR_DIR].map(d => path.join(repo, d)),
    sourceFiles: SOURCE_FILES.map(f => path.join(repo, f)),
    staleAtStart,
    check: () => stale,
    invalidate: () => log.push('invalidate'),
    delayMs: 50,
  });
  return {
    added,
    log,
    stop,
    setStale: (s: string | null) => (stale = s),
    emit: (event: string, file: string) => events.emit(event, file),
  };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

it('watches the stamp, the engine sources and the generators', () => {
  const { added, stop } = setup();
  expect(added).toEqual([
    path.join(dir, STAMP_FILE),
    path.join(repo, 'src-shared/cpp'),
    path.join(repo, 'src-shared/ops'),
    path.join(repo, 'src-shared/formats'),
    path.join(repo, 'scripts/bitsmixer/lib'),
    path.join(repo, 'scripts/bitsmixer/gen-formats.mjs'),
    path.join(repo, 'scripts/bitsmixer/gen-op-table.mjs'),
    path.join(repo, 'scripts/utils/repo.mjs'),
    path.join(repo, 'src-shared/typescript/format/common/int-value.ts'),
    path.join(repo, 'src-shared/typescript/tools/bitsmixer/op-folders.ts'),
    path.join(repo, 'vcpkg-configuration.json'),
    path.join(repo, 'vcpkg.json'),
  ]);
  stop();
});

it('a rebuilt engine invalidates the module and reloads the page, once per burst', () => {
  const { log, emit, stop } = setup();
  emit('add', path.join(dir, STAMP_FILE));
  emit('change', path.join(dir, STAMP_FILE));
  expect(log).toEqual([]);
  jest.advanceTimersByTime(60);
  expect(log).toEqual([
    'invalidate',
    'info: BitsMixer: the WebAssembly engine was rebuilt; reloading the page',
    'reload',
  ]);
  stop();
});

it('a rebuilt engine that is still stale says why, and reloads', () => {
  const { log, emit, setStale, stop } = setup();
  setStale('stale: sources changed');
  emit('change', path.join(dir, STAMP_FILE));
  jest.advanceTimersByTime(60);
  expect(log).toEqual(['invalidate', 'warn: stale: sources changed', 'reload']);
  stop();
});

it('a source change says the engine is stale once, until the engine changes', () => {
  const { log, emit, setStale, stop } = setup();
  setStale('stale: sources changed');
  emit('change', path.join(repo, 'src-shared/cpp/bineye/core/rope.cpp'));
  jest.advanceTimersByTime(60);
  emit('change', path.join(repo, 'src-shared/ops/bytes/reverse/op.json'));
  jest.advanceTimersByTime(60);
  expect(log).toEqual(['warn: stale: sources changed']);

  // Rebuilt and current: a later source change is said again
  setStale(null);
  emit('change', path.join(dir, STAMP_FILE));
  jest.advanceTimersByTime(60);
  setStale('stale: sources changed');
  emit('change', path.join(repo, 'scripts/bitsmixer/gen-op-table.mjs'));
  jest.advanceTimersByTime(60);
  expect(log.slice(1)).toEqual([
    'invalidate',
    'info: BitsMixer: the WebAssembly engine was rebuilt; reloading the page',
    'reload',
    'warn: stale: sources changed',
  ]);
  stop();
});

it.each(['src-shared/formats/tar.bmf', 'vcpkg.json'])(
  'a change to %s alone says the engine is stale',
  file => {
    const { log, emit, setStale, stop } = setup();
    setStale('stale: sources changed');
    emit('change', path.join(repo, file));
    jest.advanceTimersByTime(60);
    expect(log).toEqual(['warn: stale: sources changed']);
    stop();
  }
);

it('a source change while the engine is current says nothing', () => {
  const { log, emit, stop } = setup();
  emit('change', path.join(repo, 'src-shared/cpp/bineye/core/rope.cpp'));
  jest.advanceTimersByTime(60);
  expect(log).toEqual([]);
  stop();
});

it('a stale engine said at start is not said again on a source change', () => {
  const { log, emit, setStale, stop } = setup(true);
  setStale('stale: no stamp');
  emit('change', path.join(repo, 'src-shared/cpp/bineye/core/rope.cpp'));
  jest.advanceTimersByTime(60);
  expect(log).toEqual([]);
  stop();
});

it('other files are ignored', () => {
  const { log, emit, stop } = setup();
  emit('change', path.join(repo, 'src-app/main.tsx'));
  emit('change', path.join(dir, 'bm-engine-worker.wasm'));
  emit('change', path.join(repo, 'src-shared/cpp-other/x.cpp'));
  jest.advanceTimersByTime(60);
  expect(log).toEqual([]);
  stop();
});
