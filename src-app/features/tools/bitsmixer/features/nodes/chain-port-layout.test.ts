import { estimatedSize } from '@/bitsmixer/stores/node-sizes';
import { chainPortSize, FIELD_HEIGHT, HEX_FIELD_WIDTH } from './chain-port-layout';

it('estimates the chain input with its values folded by default', () => {
  const node = { kind: 'chainInput' } as const;
  expect(estimatedSize(node)).toEqual(chainPortSize('bytes', false));
  const open = estimatedSize(node, true);
  expect(open.width).toBeGreaterThan(HEX_FIELD_WIDTH);
  expect(open.height).toBeGreaterThan(estimatedSize(node).height + 2 * FIELD_HEIGHT);
  expect(chainPortSize('list<bytes>', true).height).toBeGreaterThan(open.height);
});
