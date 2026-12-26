import {
  INITIAL_EDIT,
  backspace,
  deleteForward,
  dragTo,
  dropHalf,
  hexDigit,
  move,
  paste,
  place,
  selectAll,
  selection,
  toggleInsert,
  typeBytes,
  typeNibble,
  type EditState,
} from './hex-edit-model';
import { PatchedBytes } from './patched-bytes';

const of = (h: string) => PatchedBytes.of(Uint8Array.from(Buffer.from(h, 'hex')));
const hex = (b: PatchedBytes) => Buffer.from(b.toBytes() ?? []).toString('hex');
const typeHex = (s: EditState, b: PatchedBytes, digits: string) =>
  [...digits].reduce((st, d) => typeNibble(st, b, hexDigit(d) ?? 0), s);

describe('the hex editor model', () => {
  describe('overwrite (the default)', () => {
    describe('over a byte that isn’t read yet', () => {
      const late = () => {
        const base: (number | undefined)[] = [undefined, 0x22, undefined, undefined];
        return { base, b: new PatchedBytes(4, i => base[i]) };
      };

      it('one digit alone changes nothing: the byte’s other half is unknown', () => {
        const { b } = late();
        typeHex(INITIAL_EDIT, b, 'a');
        const low = { ...INITIAL_EDIT, nibble: 1 as const };
        expect(typeHex(low, b, 'a')).toEqual(low);
        expect(b.version).toBe(0);
        typeHex({ ...INITIAL_EDIT, caret: 1 }, b, 'a');
        expect(b.toPatch()).toEqual([{ at: 1, delete: 1, hex: 'a2' }]);
      });

      it('two digits are the byte, whether it comes between them or not', () => {
        for (const comes of [false, true]) {
          const { base, b } = late();
          let s = typeHex(INITIAL_EDIT, b, 'f');
          expect(s).toMatchObject({ caret: 0, nibble: 1 });
          if (comes) base[0] = 0x11;
          s = typeHex(s, b, 'e');
          expect(s).toMatchObject({ caret: 1, nibble: 0 });
          expect(b.toPatch()).toEqual([{ at: 0, delete: 1, hex: 'fe' }]);
        }
      });

      it('anything else after the first digit gives it up', () => {
        const at = { offset: 0, nibble: 1 as const, column: 'hex' as const };
        const others: Record<string, (s: EditState, b: PatchedBytes) => EditState> = {
          'left and right': (s, b) =>
            move(move(s, b, 'left', false, 16, 4), b, 'right', false, 16, 4),
          'right and left': (s, b) =>
            move(move(s, b, 'right', false, 16, 4), b, 'left', false, 16, 4),
          'a click on its second digit': (s, b) => place(s, b, at, false),
          leaving: (s, b) => ({ ...dropHalf(s, b), nibble: 1 }),
        };
        for (const [name, other] of Object.entries(others)) {
          const { base, b } = late();
          const s = typeHex(INITIAL_EDIT, b, 'f');
          base[0] = 0x11;
          typeHex(other(s, b), b, 'e');
          expect([name, b.toPatch()]).toEqual([name, [{ at: 0, delete: 1, hex: '1e' }]]);
        }
        const { b } = late();
        const s = typeHex(INITIAL_EDIT, b, 'f');
        expect(dropHalf(s, b)).toEqual(INITIAL_EDIT);
        expect(backspace(s, b)).toEqual(INITIAL_EDIT);
      });

      it('a click on its second digit goes to the first', () => {
        const { b } = late();
        const at = { offset: 0, nibble: 1 as const, column: 'hex' as const };
        typeHex(place(INITIAL_EDIT, b, at, false), b, 'fe');
        expect(b.toPatch()).toEqual([{ at: 0, delete: 1, hex: 'fe' }]);
      });
    });

    it('types a nibble at a time over the bytes, then appends at the end', () => {
      const b = of('0011');
      let s = typeHex(INITIAL_EDIT, b, 'a');
      expect(hex(b)).toBe('a011');
      expect(s).toMatchObject({ caret: 0, nibble: 1 });
      s = typeHex(s, b, 'b');
      expect(hex(b)).toBe('ab11');
      expect(s).toMatchObject({ caret: 1, nibble: 0 });
      s = typeHex(s, b, 'cdef');
      expect(hex(b)).toBe('abcdef');
      expect(s).toMatchObject({ caret: 3, nibble: 0 });
    });

    it('types a 32-byte key into an empty value', () => {
      const b = of('');
      const key = '603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4';
      const s = typeHex(INITIAL_EDIT, b, key);
      expect(hex(b)).toBe(key);
      expect(b.length).toBe(32);
      expect(s.caret).toBe(32);
    });

    it('types text over the bytes, past the end too', () => {
      const b = of('000000');
      const s = typeBytes({ ...INITIAL_EDIT, caret: 1, column: 'text' }, b, Uint8Array.of(1, 2, 3));
      expect(hex(b)).toBe('00010203');
      expect(s.caret).toBe(4);
    });
  });

  describe('insert', () => {
    it('Insert toggles it; a digit then starts a new byte before the caret', () => {
      const b = of('0011');
      let s = toggleInsert({ ...INITIAL_EDIT, caret: 1 });
      expect(s.insert).toBe(true);
      s = typeHex(s, b, 'f');
      expect(hex(b)).toBe('00f011');
      s = typeHex(s, b, 'e');
      expect(hex(b)).toBe('00fe11');
      expect(s).toMatchObject({ caret: 2, nibble: 0 });
      expect(toggleInsert(s).insert).toBe(false);
    });

    it('inserts text', () => {
      const b = of('0011');
      typeBytes({ ...INITIAL_EDIT, caret: 1, insert: true }, b, Uint8Array.of(0x41));
      expect(hex(b)).toBe('004111');
    });
  });

  describe('Backspace and Delete', () => {
    it('Backspace deletes the byte before the caret', () => {
      const b = of('001122');
      const s = backspace({ ...INITIAL_EDIT, caret: 2 }, b);
      expect(hex(b)).toBe('0022');
      expect(s.caret).toBe(1);
    });

    it('Backspace after a high digit steps back within the byte, deleting nothing', () => {
      const b = of('0011');
      let s = typeHex(INITIAL_EDIT, b, 'f');
      s = backspace(s, b);
      expect(hex(b)).toBe('f011');
      expect(s).toMatchObject({ caret: 0, nibble: 0 });
    });

    it('Backspace at the start does nothing', () => {
      const b = of('00');
      backspace(INITIAL_EDIT, b);
      expect(hex(b)).toBe('00');
    });

    it('Delete deletes the byte at the caret, nothing at the end', () => {
      const b = of('001122');
      let s = deleteForward({ ...INITIAL_EDIT, caret: 1 }, b);
      expect(hex(b)).toBe('0022');
      expect(s.caret).toBe(1);
      s = deleteForward({ ...s, caret: 2 }, b);
      expect(hex(b)).toBe('0022');
    });

    it('both delete a selection', () => {
      const b = of('0011223344');
      const s = backspace({ ...INITIAL_EDIT, anchor: 1, caret: 3 }, b);
      expect(hex(b)).toBe('003344');
      expect(s).toMatchObject({ caret: 1, anchor: null });
      deleteForward({ ...INITIAL_EDIT, anchor: 2, caret: 0 }, b);
      expect(hex(b)).toBe('44');
    });
  });

  describe('selection', () => {
    it('is the range between the anchor and the caret, either way round', () => {
      expect(selection({ ...INITIAL_EDIT, anchor: 4, caret: 1 })).toEqual({ start: 1, end: 4 });
      expect(selection({ ...INITIAL_EDIT, anchor: 2, caret: 2 })).toBeNull();
      expect(selection(INITIAL_EDIT)).toBeNull();
    });

    it('Shift+arrows extend it a byte at a time, from either column', () => {
      const b = of('00112233445566778899');
      let s: EditState = { ...INITIAL_EDIT, caret: 2 };
      s = move(s, b, 'right', true, 16, 4);
      s = move(s, b, 'right', true, 16, 4);
      expect(selection(s)).toEqual({ start: 2, end: 4 });
      s = move(s, b, 'left', true, 16, 4);
      expect(selection(s)).toEqual({ start: 2, end: 3 });
      const t = move({ ...INITIAL_EDIT, caret: 3, column: 'text' }, b, 'left', true, 16, 4);
      expect(selection(t)).toEqual({ start: 2, end: 3 });
    });

    it('a drag covers the byte it started on and the one it is over', () => {
      const b = of('0011223344');
      expect(selection(dragTo(INITIAL_EDIT, b, 1, 3))).toEqual({ start: 1, end: 4 });
      expect(selection(dragTo(INITIAL_EDIT, b, 3, 1))).toEqual({ start: 1, end: 4 });
      expect(selection(dragTo(INITIAL_EDIT, b, 2, 2))).toEqual({ start: 2, end: 3 });
    });

    it('Shift+click extends from the caret', () => {
      const b = of('0011223344');
      const s = place(
        { ...INITIAL_EDIT, caret: 1 },
        b,
        { offset: 4, nibble: 0, column: 'text' },
        true
      );
      expect(selection(s)).toEqual({ start: 1, end: 4 });
      expect(s.column).toBe('text');
    });

    it('Ctrl+A selects all', () => {
      const b = of('001122');
      expect(selection(selectAll(INITIAL_EDIT, b))).toEqual({ start: 0, end: 3 });
    });

    it('typing over it replaces it, in both modes', () => {
      const b = of('0011223344');
      let s = typeHex({ ...INITIAL_EDIT, anchor: 1, caret: 4 }, b, 'ab');
      expect(hex(b)).toBe('00ab44');
      expect(s).toMatchObject({ caret: 2, nibble: 0, anchor: null });
      s = typeBytes({ ...INITIAL_EDIT, anchor: 0, caret: 3, insert: true }, b, Uint8Array.of(1));
      expect(hex(b)).toBe('01');
      expect(s.caret).toBe(1);
    });

    it('an arrow without Shift collapses it to its edge', () => {
      const b = of('0011223344');
      expect(move({ ...INITIAL_EDIT, anchor: 1, caret: 4 }, b, 'left', false, 16, 4)).toMatchObject(
        { caret: 1, anchor: null }
      );
      expect(
        move({ ...INITIAL_EDIT, anchor: 4, caret: 1 }, b, 'right', false, 16, 4)
      ).toMatchObject({ caret: 4, anchor: null });
    });
  });

  describe('moves', () => {
    const b = of('00'.repeat(40));
    it('Left and Right step a digit at a time in the hex column, a byte in the text column', () => {
      let s: EditState = { ...INITIAL_EDIT, caret: 1 };
      s = move(s, b, 'right', false, 16, 4);
      expect(s).toMatchObject({ caret: 1, nibble: 1 });
      s = move(s, b, 'right', false, 16, 4);
      expect(s).toMatchObject({ caret: 2, nibble: 0 });
      s = move(s, b, 'left', false, 16, 4);
      expect(s).toMatchObject({ caret: 1, nibble: 1 });
      const t = move({ ...INITIAL_EDIT, caret: 1, column: 'text' }, b, 'right', false, 16, 4);
      expect(t).toMatchObject({ caret: 2, nibble: 0 });
    });

    it('Up and Down move a row, and stop at the ends', () => {
      expect(move({ ...INITIAL_EDIT, caret: 20 }, b, 'up', false, 16, 4).caret).toBe(4);
      expect(move({ ...INITIAL_EDIT, caret: 4 }, b, 'up', false, 16, 4).caret).toBe(4);
      expect(move({ ...INITIAL_EDIT, caret: 30 }, b, 'down', false, 16, 4).caret).toBe(40);
    });

    it('Home and End go to the row edges, Ctrl with them to the value edges', () => {
      expect(move({ ...INITIAL_EDIT, caret: 20 }, b, 'rowStart', false, 16, 4).caret).toBe(16);
      expect(move({ ...INITIAL_EDIT, caret: 20 }, b, 'rowEnd', false, 16, 4).caret).toBe(31);
      expect(move({ ...INITIAL_EDIT, caret: 35 }, b, 'rowEnd', false, 16, 4).caret).toBe(40);
      expect(move({ ...INITIAL_EDIT, caret: 20 }, b, 'start', false, 16, 4).caret).toBe(0);
      expect(move({ ...INITIAL_EDIT, caret: 20 }, b, 'end', false, 16, 4).caret).toBe(40);
    });

    it('Page Up and Down move a page of rows', () => {
      const big = of('00'.repeat(1000));
      expect(move({ ...INITIAL_EDIT, caret: 500 }, big, 'pageDown', false, 16, 4).caret).toBe(564);
      expect(move({ ...INITIAL_EDIT, caret: 20 }, big, 'pageUp', false, 16, 4).caret).toBe(4);
    });

    it('a click puts the caret on the digit clicked', () => {
      const s = place(INITIAL_EDIT, b, { offset: 3, nibble: 1, column: 'hex' }, false);
      expect(s).toMatchObject({ caret: 3, nibble: 1, column: 'hex', anchor: null });
      expect(place(INITIAL_EDIT, b, { offset: 99, nibble: 1, column: 'hex' }, false)).toMatchObject(
        { caret: 40, nibble: 0 }
      );
    });
  });

  describe('paste', () => {
    it('replaces the selection, else inserts or types over by the mode', () => {
      const b = of('00112233');
      paste({ ...INITIAL_EDIT, anchor: 1, caret: 3 }, b, Uint8Array.of(0xaa));
      expect(hex(b)).toBe('00aa33');
      paste({ ...INITIAL_EDIT, caret: 1, insert: true }, b, Uint8Array.of(0xbb, 0xcc));
      expect(hex(b)).toBe('00bbccaa33');
      const s = paste({ ...INITIAL_EDIT, caret: 4 }, b, Uint8Array.of(1, 2, 3));
      expect(hex(b)).toBe('00bbccaa010203');
      expect(s.caret).toBe(7);
    });
  });

  it('hexDigit takes 0-9, a-f and A-F only', () => {
    expect(hexDigit('a')).toBe(10);
    expect(hexDigit('F')).toBe(15);
    expect(hexDigit('7')).toBe(7);
    expect(hexDigit('g')).toBeNull();
    expect(hexDigit('Enter')).toBeNull();
  });
});
