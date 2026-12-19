import { PatchedBytes, type PatchPiece } from './patched-bytes';
import { sharePatchPieces } from '@shared/tools/bitsmixer/edit/input-value';

/** Characters of hex the patches hold, counting each piece once however many patches have it */
function heldHex(patches: PatchPiece[][]): number {
  const seen = new Set<PatchPiece>();
  let hex = 0;
  for (const patch of patches)
    for (const piece of patch)
      if (!seen.has(piece)) {
        seen.add(piece);
        hex += piece.hex.length;
      }
  return hex;
}

/** 200 edits of a 64 MiB Input: each one types 16 bytes at a place of its own */
function editsOfALargeInput(share: boolean): PatchPiece[][] {
  const base = 64 * 1024 * 1024;
  const bytes = new PatchedBytes(base, () => 0);
  const patches: PatchPiece[][] = [];
  let previous: PatchPiece[] = [];
  for (let i = 0; i < 200; i++) {
    const at = 1000 + i * 100_000;
    bytes.replace(
      at,
      0,
      Uint8Array.from({ length: 16 }, (_, k) => (i + k) & 0xff)
    );
    const made = bytes.toPatch();
    const patch = share ? sharePatchPieces(made, previous) : made;
    patches.push(patch);
    previous = patch;
  }
  return patches;
}

describe('the patches of a history of edits', () => {
  it('share the pieces an edit left alone', () => {
    const own = heldHex(editsOfALargeInput(false));
    const shared = heldHex(editsOfALargeInput(true));
    expect(own).toBe((32 * (200 * 201)) / 2);
    expect(shared).toBe(32 * 200);
    expect(shared).toBeLessThan(own / 50);
  });

  it('keeps the pieces that changed', () => {
    const before: PatchPiece[] = [{ at: 5, delete: 0, hex: 'aa' }];
    const next: PatchPiece[] = [
      { at: 5, delete: 0, hex: 'aa' },
      { at: 9, delete: 1, hex: 'bb' },
      { at: 5, delete: 0, hex: 'cc' },
    ];
    const made = sharePatchPieces(next, before);
    expect(made[0]).toBe(before[0]);
    expect(made[1]).toBe(next[1]);
    expect(made[2]).toBe(next[2]);
  });
});
