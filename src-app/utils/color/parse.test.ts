import { parseRgb } from './parse';

it.each<[string, [number, number, number]]>([
  ['#000', [0, 0, 0]],
  ['#fA3', [255, 170, 51]],
  ['#1e293b', [30, 41, 59]],
  ['#E977C3', [233, 119, 195]],
  ['  #ffffff ', [255, 255, 255]],
  ['rgb(10, 20, 30)', [10, 20, 30]],
  ['rgb(10 20 30)', [10, 20, 30]],
  ['RGB(1,2,3)', [1, 2, 3]],
  ['rgba(10, 20, 30, 1)', [10, 20, 30]],
  ['rgb(10 20 30 / 1.0)', [10, 20, 30]],
])('reads %s', (color, rgb) => {
  expect(parseRgb(color)).toEqual(rgb);
});

it.each([
  '',
  '#',
  '#12',
  '#12345',
  '#1234567',
  '#ggg',
  '#-12',
  '#12345g',
  '#g23456',
  '#12 456',
  '#@@@@@@',
  '#``````',
  '123456',
  'red',
  'var(--x)',
  'rgb(1, 2)',
  'rgb(1%, 2%, 3%)',
  'hsl(10, 20%, 30%)',
])("gives null for %p, which isn't one of its notations", color => {
  expect(parseRgb(color)).toBeNull();
});

it.each(['#1234', '#12345678', 'rgba(1, 2, 3, 0.5)', 'rgb(1 2 3 / 50%)'])(
  'gives null for %s, which may be see-through',
  color => {
    expect(parseRgb(color)).toBeNull();
  }
);
