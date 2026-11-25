/** @jest-environment node */
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { isOpFile, watchOps } from './ops-watch';

const opsDir = path.resolve('/repo/src-shared/ops');

function setup() {
  const events = new EventEmitter();
  const added: string[] = [];
  const log: string[] = [];
  const server = {
    watcher: {
      add: (p: string | readonly string[]) => added.push(...(typeof p === 'string' ? [p] : p)),
      on: (e: string, l: (f: string) => void) => events.on(e, l),
      off: (e: string, l: (f: string) => void) => events.off(e, l),
    },
    info: (m: string) => log.push(`info: ${m}`),
  };
  const stop = watchOps(server, { opsDir, invalidate: () => log.push('invalidate') });
  return { events, added, log, stop };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('the dev server’s watch on the ops', () => {
  it('knows an op’s spec and texts, not the engine’s texts, vectors or other folders', () => {
    expect(isOpFile(opsDir, path.join(opsDir, 'parse/json-parse/op.json'))).toBe(true);
    expect(isOpFile(opsDir, path.join(opsDir, 'parse/json-parse/texts.en.json'))).toBe(true);
    expect(isOpFile(opsDir, path.join(opsDir, 'parse/json-parse/vectors/made.json'))).toBe(false);
    expect(isOpFile(opsDir, path.join(opsDir, 'texts.en.json'))).toBe(false);
    // The parameters several ops share (task 140 fix 1), at the root only
    expect(isOpFile(opsDir, path.join(opsDir, 'shared-params.json'))).toBe(true);
    expect(isOpFile(opsDir, path.join(opsDir, 'parse/shared-params.json'))).toBe(false);
    expect(isOpFile(opsDir, path.resolve('/repo/src-app/op.json'))).toBe(false);
  });

  it('an op folder added or removed drops the ops module once, after the files settle', () => {
    const { events, added, log, stop } = setup();
    expect(added).toEqual([opsDir]);
    events.emit('add', path.join(opsDir, 'scratch/copy/op.json'));
    events.emit('add', path.join(opsDir, 'scratch/copy/texts.en.json'));
    events.emit('add', path.join(opsDir, 'scratch/copy/vectors/made.json'));
    expect(log).toEqual([]);
    jest.advanceTimersByTime(300);
    expect(log).toEqual([
      'invalidate',
      'info: BitsMixer: the ops changed (scratch/copy/op.json, scratch/copy/texts.en.json): reload the page to see them',
    ]);
    events.emit('unlink', path.join(opsDir, 'scratch/copy/op.json'));
    jest.advanceTimersByTime(300);
    expect(log.filter(l => l === 'invalidate')).toHaveLength(2);
    stop();
    events.emit('add', path.join(opsDir, 'other/op.json'));
    jest.advanceTimersByTime(300);
    expect(log.filter(l => l === 'invalidate')).toHaveLength(2);
  });
});
