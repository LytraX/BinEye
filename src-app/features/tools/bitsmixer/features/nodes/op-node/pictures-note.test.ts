import '@i18n';
import { opText, registerOpTexts } from '@shared/tools/bitsmixer/ops';
import {
  coloursFrom,
  comparedAs,
  differText,
  RASTER_CODES,
  RASTER_OPERATION,
  rasterReads,
  whereText,
} from './pictures-note';

describe('what Compare images says of its pictures', () => {
  it('names the one with a palette, and the one that had to become 16 bits', () => {
    expect(comparedAs('rgba8', 'bgr8')).toEqual([[], []]);
    expect(comparedAs('index8', 'rgba8')).toEqual([['palette'], []]);
    expect(comparedAs('grey16be', 'grey8')).toEqual([[], ['widened']]);
    expect(comparedAs('index8', 'rgba16')).toEqual([['palette', 'widened'], []]);
  });

  it('names a grey one beside one in colour', () => {
    expect(comparedAs('grey8', 'rgba8')).toEqual([['grey'], []]);
    expect(comparedAs('rgba16', 'grey1')).toEqual([[], ['grey', 'widened']]);
    expect(comparedAs('grey8', 'grey1')).toEqual([[], []]);
    expect(coloursFrom('grey8', ['grey8', 'grey8', 'index8'])).toEqual(['grey']);
    expect(coloursFrom('grey8', ['grey8'])).toEqual([]);
  });

  it('counts the pixels that differ', () => {
    expect(differText(0n, 65536)).toBe('0 of 65,536 pixels differ');
    expect(differText(1n, 65536)).toBe('1 of 65,536 pixels differs');
    expect(differText(12345n, 65536)).toBe('12,345 of 65,536 pixels differ');
  });

  it('says the rectangle of what differs, and nothing of a record that has none', () => {
    const json = '{"left":244,"top":112,"width":67,"height":84}';
    expect(whereText(json)).toBe('67 × 84 at 244, 112');
    expect(whereText(json.slice(0, -8))).toBeNull();
    expect(whereText('{"left":244,"top":112}')).toBeNull();
    expect(whereText('null')).toBeNull();
  });
});

describe('what Raster operation reads', () => {
  registerOpTexts();
  const words = Object.keys(RASTER_CODES).map(name => ({
    name,
    does: opText(RASTER_OPERATION, `params.operation.values.${name}`).toLowerCase(),
  }));

  it.each(words)('$name: the pictures that its words name', ({ name, does }) => {
    expect(rasterReads(RASTER_CODES[name])).toEqual({
      source: does.split(': ')[1].includes('source'),
      pattern: does.split(': ')[1].includes('pattern'),
    });
  });

  it('has the codes of the op’s own description, for every name', () => {
    const said = opText(RASTER_OPERATION, 'description').matchAll(/([A-Z]+) 0x([0-9A-F]{2})/g);
    const codes = [...said].map(([, name, code]) => [name.toLowerCase(), parseInt(code, 16)]);
    expect(Object.fromEntries(codes)).toEqual(RASTER_CODES);
  });
});
