/**
 * The per-device map's two kinds of entry: Save to file destinations by node id and sidebar pins
 * by sheet, side by side under one owner.
 */
import {
  bindDestination,
  bindingOffer,
  copyDestinations,
  isPinsValue,
  pinsFromValue,
  pinsKey,
  pinsOf,
  pruneDestinations,
  setPins,
  type SaveBindings,
} from './save-bindings';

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
});
