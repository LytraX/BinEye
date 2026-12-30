/** What Decode image and Draw SVG say of the SVG they drew */
import '@i18n';
import { render } from '@testing-library/react';
import { registerOpTexts } from '@shared/tools/bitsmixer/ops';
import type { SvgFacts, SvgMissing } from '@shared/tools/bitsmixer/decode-facts';
import { DecodeNotes } from './decode-view';
import { SvgNotes } from './svg-notes';

registerOpTexts();

const lines = (facts: SvgFacts, on?: string) =>
  [...render(<SvgNotes facts={facts} on={on} />).container.children].map(line => line.textContent);

const PLAIN: SvgFacts = { width: 1000, height: 1000 };

describe('an SVG that was drawn', () => {
  it('is said on Decode image, with its size and its ground', () => {
    const facts = { frames: 1, first: 1, svg: PLAIN };
    const { container } = render(
      <DecodeNotes opId="image.file.decode" facts={facts} file={facts} />
    );
    expect(container.textContent).toBe('An SVG, drawn 1,000 × 1,000 on white');
  });

  it('needs no words on Draw SVG, whose rows say it', () => {
    expect(lines(PLAIN, 'white')).toEqual([]);
  });

  it('says what of it isn’t drawn, and how often', () => {
    expect(lines({ ...PLAIN, missing: { text: 3 } }, 'white')).toEqual(['Not drawn: text (3)']);
    expect(lines({ ...PLAIN, missing: { image: 1200, mask: 1 } })).toEqual([
      'An SVG, drawn 1,000 × 1,000 on white',
      'Not drawn: pictures (1,200), masks (1)',
    ]);
  });

  it('has a word for everything the engine counts', () => {
    const all: SvgMissing[] = [
      ...(['text', 'image', 'html', 'mask', 'filter', 'pattern', 'marker', 'blend'] as const),
      ...(['clip', 'animation', 'script', 'style', 'colour', 'outside', 'itself'] as const),
      'damaged',
    ];
    const missing = Object.fromEntries(all.map(what => [what, 1]));
    const [line] = lines({ ...PLAIN, missing }, 'black');
    expect(line).not.toContain('tools.bitsmixer');
    expect(line?.match(/\(1\)/g)).toHaveLength(all.length);
  });

  it.each([
    ['white', 'The picture is all white. A white drawing shows on black'],
    ['black', 'The picture is all black. A black drawing shows on white'],
    ['nothing', 'The picture is empty'],
  ])('says that nothing of it shows on %s', (on, said) => {
    expect(lines({ ...PLAIN, blank: true }, on)).toEqual([said]);
  });

  it.each(['white', 'black', 'nothing', undefined])(
    'gives no advice about the ground when all it has isn’t drawn (%s)',
    on => {
      const said = lines({ ...PLAIN, blank: true, missing: { text: 1 } }, on);
      expect(said.at(-1)).toBe('Not drawn: text (1)');
      expect(said).toHaveLength(on ? 1 : 2);
      expect(said.join()).not.toContain('all white');
    }
  );

  it('names Draw SVG where Decode image drew white on white', () => {
    expect(lines({ ...PLAIN, blank: true })[1]).toBe(
      'The picture is all white. Draw SVG can draw it on black'
    );
  });
});
