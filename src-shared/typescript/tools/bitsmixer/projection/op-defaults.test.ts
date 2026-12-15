import type { OpParam } from '../op-spec';
import { isDefaultValue } from './op-defaults';

const param = (p: object) => p as OpParam;

it('a default is the spec’s, or the first value where it has none', () => {
  const order = param({ id: 'order', type: 'enum', values: ['big', 'little'] });
  expect(isDefaultValue(order, 'big')).toBe(true);
  expect(isDefaultValue(order, 'little')).toBe(false);
});

it('bytes are compared by their hex', () => {
  const key = param({ id: 'key', type: 'bytes', default: { hex: '0aff' } });
  expect(isDefaultValue(key, { hex: '0AFF' })).toBe(true);
  expect(isDefaultValue(key, { hex: '0afe' })).toBe(false);
  expect(isDefaultValue(param({ id: 'key', type: 'bytes' }), { hex: '' })).toBe(true);
});
