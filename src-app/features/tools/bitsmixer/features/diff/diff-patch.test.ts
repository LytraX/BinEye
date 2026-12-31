import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { SaveValueChanged } from '@/bitsmixer/features/save/save-value';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { usePinDrafts } from '@/bitsmixer/stores/pin-drafts';
import { patchPieces } from './diff-patch';

// An engine whose op follows the names asked for, as the runtime's edit does
const SHORT = new TextEncoder().encode('--- Old\n+++ New\n');
let mockPatch = SHORT;
/** The engine's graph generation: an edit that reached it, synced or not */
let mockGeneration = 0;
let mockFailure: Error | null = null;
const mockRequest = jest.fn((_node: string, _port: string, offset: number, n: number) => ({
  result: mockFailure
    ? Promise.reject(mockFailure)
    : Promise.resolve({
        bytes: mockPatch.subarray(offset, offset + n),
        total: mockPatch.length,
      }),
  cancel: () => undefined,
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: {
    ensureClient: () =>
      Promise.resolve({
        request: mockRequest,
        get generation() {
          return mockGeneration;
        },
      }),
    engineParams: () => {
      const names = usePinDrafts.getState().patches.d;
      return names ? { nameA: names.a, nameB: names.b } : undefined;
    },
  },
}));

const names = { a: 'Old', b: 'New' };
const whole = async () => {
  let text = '';
  for await (const piece of patchPieces('d', names, () => runtime.ensureClient()))
    text += new TextDecoder().decode(piece);
  return text;
};

beforeEach(() => {
  mockPatch = SHORT;
  mockGeneration = 0;
  useEngineStore.getState().setSynced(0);
  useEngineStore.getState().setKeys({ 'd~copy': 'k1' });
});

afterEach(() => {
  mockFailure = null;
  mockRequest.mockClear();
});

it('reads the patch of the view’s own op, and takes the op away after', async () => {
  expect(await whole()).toBe('--- Old\n+++ New\n');
  expect(new Set(mockRequest.mock.calls.map(([node]) => node))).toEqual(new Set(['d~copy']));
  expect(usePinDrafts.getState().patches.d).toBeUndefined();
});

it('keeps the op for a save while a copy beside it ends', async () => {
  const save = patchPieces('d', names, () => runtime.ensureClient());
  await save.next();
  await whole();
  expect(usePinDrafts.getState().patches.d).toEqual(names);
  await save.return(undefined);
  expect(usePinDrafts.getState().patches.d).toBeUndefined();
});

it('gives the op’s refusal at once, and takes the op away', async () => {
  mockFailure = new BmError('op-error', 'compared as bytes');
  await expect(whole()).rejects.toBe(mockFailure);
  expect(mockRequest).toHaveBeenCalledTimes(1);
  expect(usePinDrafts.getState().patches.d).toBeUndefined();
});

describe('a side that changes between two pieces', () => {
  const MIB = 1024 * 1024;
  const patchOf = (letter: string) => new TextEncoder().encode(letter.repeat(2 * MIB + 5));
  /** An edit reaches the engine: the patch is another one from now on */
  const edit = () => {
    mockGeneration++;
    mockPatch = patchOf('b');
  };
  const sync = (key: string) => {
    useEngineStore.getState().setKeys({ 'd~copy': key });
    useEngineStore.getState().setSynced(mockGeneration);
  };

  beforeEach(() => {
    mockPatch = patchOf('a');
  });

  it('ends the patch, never going on with the other one', async () => {
    const pieces = patchPieces('d', names, () => runtime.ensureClient());
    expect((await pieces.next()).value).toEqual(patchOf('a').subarray(0, MIB));
    edit();
    sync('k2');
    await expect(pieces.next()).rejects.toBeInstanceOf(SaveValueChanged);
    expect(usePinDrafts.getState().patches.d).toBeUndefined();
  });

  it('is waited for while the edit is on its way, and an edit elsewhere goes on', async () => {
    const pieces = patchPieces('d', names, () => runtime.ensureClient());
    await pieces.next();
    edit();
    const next = pieces.next();
    const ended = expect(next).rejects.toBeInstanceOf(SaveValueChanged);
    await new Promise(r => setTimeout(r, 20));
    sync('k2');
    await ended;

    mockPatch = patchOf('a');
    sync('k1');
    const other = patchPieces('d', names, () => runtime.ensureClient());
    await other.next();
    mockGeneration++;
    const second = other.next();
    await new Promise(r => setTimeout(r, 20));
    sync('k1');
    expect((await second).value).toHaveLength(MIB);
    expect((await other.next()).value).toHaveLength(5);
    expect((await other.next()).done).toBe(true);
  });
});
