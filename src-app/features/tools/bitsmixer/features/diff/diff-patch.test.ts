import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { usePinDrafts } from '@/bitsmixer/stores/pin-drafts';
import { patchPieces } from './diff-patch';

// An engine whose op follows the names asked for, as the runtime's edit does
const mockPatch = new TextEncoder().encode('--- Old\n+++ New\n');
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
    ensureClient: () => Promise.resolve({ request: mockRequest }),
    engineParams: () => {
      const names = usePinDrafts.getState().patches.d;
      return names ? { nameA: names.a, nameB: names.b } : undefined;
    },
  },
}));

const names = { a: 'Old', b: 'New' };
const whole = async () => {
  let text = '';
  for await (const piece of patchPieces('d', names)) text += new TextDecoder().decode(piece);
  return text;
};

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
  const save = patchPieces('d', names);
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
