/**
 * The per-device map's two kinds of entry: Save to file destinations by node id and sidebar pins
 * by sheet, side by side under one owner.
 */
import {
  isPinsValue,
  pinEntry,
  pinsFromValue,
  readPinEntry as readEntry,
} from '../../../domain/pin-entry';
import {
  pinEntryForms,
  REPORT_MODES,
  bindDestination,
  bindingOffer,
  copyDestinations,
  folderKey,
  pinsKey,
  pinsOf,
  pruneDestinations,
  setPins,
  type SaveBindings,
} from './save-bindings';

const readPinEntry = (entry: string, isMonitor: (id: string) => boolean) =>
  readEntry(entry, isMonitor, REPORT_MODES);

const OWNER = 'doc /a.bm';

describe('the per-device map', () => {
  it('keeps a sheet’s pins in order, once each, beside a destination', () => {
    const map: SaveBindings<string> = new Map();
    bindDestination(map, OWNER, 'save-1', '/out.bin');
    setPins(map, OWNER, 's1', ['n3', 'n1', 'n3']);
    expect(pinsOf(map, OWNER, 's1')).toEqual(['n3', 'n1']);
    expect(map.get(OWNER)?.get('save-1')).toBe('/out.bin');
    setPins(map, OWNER, 's1', []);
    expect(map.get(OWNER)?.has(pinsKey('s1'))).toBe(false);
    expect(map.get(OWNER)?.get('save-1')).toBe('/out.bin');
  });

  it('keeps the window’s pins apart from the panel’s, copied and pruned as they are', () => {
    const map: SaveBindings<string> = new Map();
    setPins(map, OWNER, 's1', ['n1']);
    setPins(map, OWNER, 's1', ['n2', 'n9'], 'window');
    setPins(map, OWNER, 'gone', ['n1'], 'window');
    expect(pinsOf(map, OWNER, 's1')).toEqual(['n1']);
    expect(pinsOf(map, OWNER, 's1', 'window')).toEqual(['n2', 'n9']);
    expect(pinsKey('s1', 'window')).toBe('window-pins:s1');
    copyDestinations(map, OWNER, 'doc /w.bm');
    expect(pinsOf(map, 'doc /w.bm', 's1', 'window')).toEqual(['n2', 'n9']);
    expect(bindingOffer(map, 'doc /c.bm', pinsKey('s1', 'window'))).toBeNull();
    pruneDestinations(map, OWNER, [], { s1: ['n1', 'n2'] });
    expect([...(map.get(OWNER) ?? [])].sort()).toEqual([
      ['pins:s1', 'n1'],
      ['window-pins:s1', 'n2'],
    ]);
    setPins(map, OWNER, 's1', [], 'window');
    expect(pinsOf(map, OWNER, 's1')).toEqual(['n1']);
  });

  it('reads only a list of ids as pins', () => {
    expect(isPinsValue('n1 n2')).toBe(true);
    expect(isPinsValue('n1  n2')).toBe(false);
    expect(isPinsValue('/a/path')).toBe(false);
    expect(pinsFromValue('n1 n2 n1')).toEqual(['n1', 'n2']);
    expect(pinsFromValue({ handle: true })).toEqual([]);
  });

  it('copies both kinds on Save As, and never offers pins to a node', () => {
    const map: SaveBindings<string> = new Map();
    bindDestination(map, OWNER, 'save-1', '/out.bin');
    setPins(map, OWNER, 's1', ['n1']);
    copyDestinations(map, OWNER, 'doc /b.bm');
    expect(pinsOf(map, 'doc /b.bm', 's1')).toEqual(['n1']);
    expect(map.get('doc /b.bm')?.get('save-1')).toBe('/out.bin');
    expect(bindingOffer(map, 'doc /c.bm', pinsKey('s1'))).toBeNull();
    expect(bindingOffer(map, 'doc /c.bm', 'save-1')).toBe('/out.bin');
  });

  it('leaves no pins of the file that a Save As replaces', () => {
    const map: SaveBindings<string> = new Map();
    const older = 'doc /older.bm';
    bindDestination(map, OWNER, 'save-1', '/out.bin');
    setPins(map, OWNER, 's1', ['n1']);
    for (const place of ['panel', 'window'] as const) {
      setPins(map, older, 's1', ['n2', 'n3'], place);
      setPins(map, older, 's2', ['n4'], place);
    }
    copyDestinations(map, OWNER, older);
    expect(map.get(older)).toEqual(map.get(OWNER));
    // With nothing to copy too
    map.delete(OWNER);
    copyDestinations(map, OWNER, older);
    expect([...(map.get(older) ?? [])]).toEqual([['save-1', '/out.bin']]);
  });

  it('prunes destinations of missing nodes, and pins of missing sheets and monitors', () => {
    const map: SaveBindings<string> = new Map();
    bindDestination(map, OWNER, 'save-1', '/one.bin');
    bindDestination(map, OWNER, 'save-2', '/two.bin');
    setPins(map, OWNER, 's1', ['n1', 'n2']);
    setPins(map, OWNER, 's2', ['n9']);
    setPins(map, OWNER, 's3', ['n4']);
    pruneDestinations(map, OWNER, ['save-1']);
    // Without the sheets: the pins stay
    expect(pinsOf(map, OWNER, 's3')).toEqual(['n4']);
    pruneDestinations(map, OWNER, ['save-1'], { s1: ['n2', 'n7'], s2: [] });
    expect([...(map.get(OWNER)?.keys() ?? [])].sort()).toEqual(['pins:s1', 'save-1']);
    expect(pinsOf(map, OWNER, 's1')).toEqual(['n2']);
  });

  it('keeps a node’s folder beside its file, and prunes both with the node', () => {
    const map: SaveBindings<string> = new Map();
    bindDestination(map, OWNER, 'save-1', '/one.bin');
    bindDestination(map, OWNER, folderKey('save-1'), '/frames');
    bindDestination(map, OWNER, folderKey('save-2'), '/others');
    pruneDestinations(map, OWNER, ['save-1']);
    expect([...(map.get(OWNER) ?? [])]).toEqual([
      ['save-1', '/one.bin'],
      [folderKey('save-1'), '/frames'],
    ]);
  });
});

describe('a pin’s entry', () => {
  it('holds the mode in an id’s letters, and reads back', () => {
    expect(pinEntry('n1', 'preview')).toBe('n1..preview');
    expect(pinEntry('n1')).toBe('n1');
    expect(isPinsValue(`${pinEntry('n1', 'edit')} n2`)).toBe(true);
    expect(readPinEntry('n1..split', () => false)).toEqual({ id: 'n1', mode: 'split' });
    expect(readPinEntry('n1', () => true)).toEqual({ id: 'n1' });
    // An id that itself ends like a mode stays whole
    expect(readPinEntry('a..edit', id => id === 'a..edit')).toEqual({ id: 'a..edit' });
  });

  it('is the bare id when an id has no room for a mode', () => {
    const long = 'n'.repeat(60);
    expect(pinEntry(long, 'preview')).toBe(long);
    expect(pinEntryForms(long, true)).toEqual([long]);
  });

  it('survives a prune that keeps its Report, and goes with the Report', () => {
    const map: SaveBindings<string> = new Map();
    setPins(map, OWNER, 's1', [pinEntry('n1', 'preview'), 'n2']);
    pruneDestinations(map, OWNER, [], { s1: [...pinEntryForms('n1', true), 'n2'] });
    expect(pinsOf(map, OWNER, 's1')).toEqual(['n1..preview', 'n2']);
    pruneDestinations(map, OWNER, [], { s1: ['n2'] });
    expect(pinsOf(map, OWNER, 's1')).toEqual(['n2']);
  });

  it('holds the lock of the tab shown, after a mode or alone, and reads back', () => {
    expect(pinEntry('n1', 'preview', true)).toBe('n1..preview..lock');
    expect(pinEntry('n2', undefined, true)).toBe('n2..lock');
    expect(isPinsValue('n1..preview..lock n2..lock')).toBe(true);
    const none = () => false;
    expect(readPinEntry('n1..preview..lock', none)).toEqual({
      ...{ id: 'n1', mode: 'preview', locked: true },
    });
    expect(readPinEntry('n2..lock', none)).toEqual({ id: 'n2', locked: true });
    // Ids that themselves end like a lock or a mode stay whole
    expect(readPinEntry('a..lock', id => id === 'a..lock')).toEqual({ id: 'a..lock' });
    expect(readPinEntry('a..lock..lock', id => id === 'a..lock')).toEqual({
      ...{ id: 'a..lock', locked: true },
    });
    expect(readPinEntry('a..edit..lock', id => id === 'a..edit')).toEqual({
      ...{ id: 'a..edit', locked: true },
    });
  });

  it('leaves the mode out before the lock when an id has no room for both', () => {
    const forms = (length: number) => {
      const id = 'n'.repeat(length);
      return pinEntry(id, 'preview', true).slice(length);
    };
    expect([49, 50, 58, 59].map(forms)).toEqual(['..preview..lock', '..lock', '..lock', '']);
    expect(pinEntryForms('n'.repeat(58), true).every(e => e.length <= 64)).toBe(true);
  });

  it('survives a prune in every form it can have, for a monitor of any kind', () => {
    for (const report of [false, true])
      for (const mode of report ? ([undefined, 'edit', 'split', 'preview'] as const) : [undefined])
        for (const locked of [false, true])
          for (const place of ['panel', 'window'] as const) {
            const map: SaveBindings<string> = new Map();
            const entry = pinEntry('n1', mode, locked);
            setPins(map, OWNER, 's1', [entry, 'n2'], place);
            pruneDestinations(map, OWNER, [], { s1: pinEntryForms('n1', report) });
            expect(pinsOf(map, OWNER, 's1', place)).toEqual([entry]);
          }
  });
});
