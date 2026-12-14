import { givenName, isNameable, portNames, storedName } from './node-names';
import { namesOf } from '../../../utils/names';
import type { BmUiNode } from './sheet';

const node = (id: string, kind: string, fields: object = {}) =>
  ({ id, kind, x: 0, y: 0, ...fields }) as unknown as BmUiNode;
const opaque = (id: string, raw: object) => node(id, 'opaque', { raw });
const port = (id: string, kind: 'chainInput' | 'chainOutput', name: string) =>
  node(id, kind, { raw: { name } });

const nodes = [
  node('key', 'input', { name: 'Key' }),
  node('view', 'monitor.hex', { name: 'Key' }),
  node('blank', 'input.list', { name: ' ' }),
  node('plain', 'monitor.check'),
  node('op', 'op', { name: 'Sum' }),
  node('use', 'chain', { raw: { name: 'Tag' } }),
  opaque('later', { type: 'recorder', name: 'Speed' }),
  opaque('laterOp', { type: 'op', name: 'Hash' }),
  opaque('odd', { type: 'recorder', name: 5 }),
  port('i1', 'chainInput', 'Data'),
  port('i2', 'chainInput', 'Salt'),
  port('o1', 'chainOutput', 'Data'),
];

it('shows a name where the kind has one, and a newer kind’s; not an op’s or an instance’s', () => {
  expect(nodes.map(n => [n.id, givenName(n)]).filter(([, name]) => name)).toEqual([
    ['key', 'Key'],
    ['view', 'Key'],
    ['later', 'Speed'],
  ]);
  expect(nodes.filter(isNameable).map(n => n.id)).toEqual(['key', 'view', 'blank', 'plain']);
});

it('has one set of names for a sheet’s nodes, the ports’ own apart from it', () => {
  expect(namesOf(nodes, storedName)).toEqual(['Key', 'Key', 'Sum', 'Tag', 'Speed', 'Hash']);
  expect(namesOf(nodes, storedName, 'key')).toEqual(['Key', 'Sum', 'Tag', 'Speed', 'Hash']);
  expect(portNames(nodes, 'chainInput', 'i2')).toEqual(['Data']);
  expect(portNames(nodes, 'chainOutput')).toEqual(['Data']);
});
