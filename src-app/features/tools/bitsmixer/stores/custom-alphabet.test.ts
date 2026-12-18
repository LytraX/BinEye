import { NAMED_ALPHABETS } from '@shared/tools/bitsmixer/alphabet';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { withParam } from '@shared/tools/bitsmixer/edit/custom-alphabet';
import { useSheetStore } from './sheet-store';

// Picking Custom starts from the alphabet you had
describe('picking Custom', () => {
  const B58 = NAMED_ALPHABETS[58];
  const spec = specOf('encode.base58.encode');

  it('takes the chosen alphabet when the custom one was never set', () => {
    // A new node: the spec's default in `custom`
    const fresh = { alphabet: 'ripple', custom: B58.bitcoin };
    expect(withParam(spec, fresh, 'alphabet', 'custom')).toEqual({
      alphabet: 'custom',
      custom: B58.ripple,
    });
    // An old sheet: no `custom` (nor `alphabet`: Bitcoin's, the default)
    expect(withParam(spec, {}, 'alphabet', 'custom')).toEqual({
      alphabet: 'custom',
      custom: B58.bitcoin,
    });
    // Empty
    expect(withParam(spec, { alphabet: 'flickr', custom: '' }, 'alphabet', 'custom')).toEqual({
      alphabet: 'custom',
      custom: B58.flickr,
    });
  });

  it('keeps a custom alphabet the user set', () => {
    const a = B58.bitcoin;
    const swappedStart = a[1] + a[0] + a.slice(2);
    const swappedEnd = a.slice(0, 56) + a[57] + a[56];
    for (const custom of [swappedStart, swappedEnd]) {
      expect(withParam(spec, { alphabet: 'ripple', custom }, 'alphabet', 'custom')).toEqual({
        alphabet: 'custom',
        custom,
      });
    }
  });

  it('changes nothing else: another value, another parameter', () => {
    const params = { alphabet: 'custom', custom: B58.ripple };
    expect(withParam(spec, params, 'alphabet', 'flickr')).toEqual({
      alphabet: 'flickr',
      custom: B58.ripple,
    });
    const b64 = specOf('encode.base64.encode');
    expect(withParam(b64, { alphabet: 'url', padding: true }, 'padding', false)).toEqual({
      alphabet: 'url',
      padding: false,
    });
    expect(withParam(b64, { alphabet: 'imap' }, 'alphabet', 'custom')).toEqual({
      alphabet: 'custom',
      custom: NAMED_ALPHABETS[64].imap,
    });
  });

  it('the sheet’s setParam does it', () => {
    const s = useSheetStore.getState();
    s.reset();
    const id = s.addNode({ kind: 'op', op: 'encode.base32.encode' }, { x: 0, y: 0 });
    useSheetStore.getState().setParam(id, 'alphabet', 'zbase32');
    useSheetStore.getState().setParam(id, 'alphabet', 'custom');
    const node = useSheetStore.getState().nodes.find(n => n.id === id);
    expect(node?.kind === 'op' && node.params.custom).toBe(NAMED_ALPHABETS[32].zbase32);
  });
});
