import { parseCssColor } from './css-color';

describe('parseCssColor', () => {
  it('reads rgb(), rgba() and hex as #rrggbb plus an opacity', () => {
    expect(parseCssColor('rgb(249, 230, 92)')).toEqual({ color: '#f9e65c', opacity: 1 });
    expect(parseCssColor('rgba(0, 0, 0, 0.25)')).toEqual({ color: '#000000', opacity: 0.25 });
    expect(parseCssColor('rgb(1 2 3 / 50%)')).toEqual({ color: '#010203', opacity: 0.5 });
    expect(parseCssColor('#f9e65c')).toEqual({ color: '#f9e65c', opacity: 1 });
    expect(parseCssColor('#000')).toEqual({ color: '#000000', opacity: 1 });
  });

  it('keeps a zero alpha (gradient stops, the colour circle) and reads transparent', () => {
    expect(parseCssColor('rgba(120, 86, 52, 0)')).toEqual({ color: '#785634', opacity: 0 });
    expect(parseCssColor('transparent')).toEqual({ color: '#000000', opacity: 0 });
  });

  it('has no colour for what it can not read', () => {
    expect(parseCssColor('red')).toBeNull();
    expect(parseCssColor('rgb(1, 2)')).toBeNull();
    expect(parseCssColor('')).toBeNull();
    expect(parseCssColor(null)).toBeNull();
  });
});

it('reads the srgb colour a computed color-mix() is', () => {
  expect(parseCssColor('color(srgb 1 0.5 0 / 0.25)')).toEqual({ color: '#ff8000', opacity: 0.25 });
  expect(parseCssColor('color(srgb 0 0 1)')).toEqual({ color: '#0000ff', opacity: 1 });
});
