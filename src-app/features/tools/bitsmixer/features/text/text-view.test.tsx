/** The Text view's scrollbar while the rows it goes to aren't here */
import '@i18n';
import { render } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { BLOCK } from '@shared/tools/bitsmixer/line-index';
import styles from '@/bitsmixer/features/hex/hex-view.module.scss';
import { TextView } from './text-view';

jest.mock('@ui/canvas/canvas-scale', () => ({
  useCanvasScale: () => 1,
  prepareCanvas: () => null,
}));

const nothing = () => undefined;
const props: ComponentProps<typeof TextView> = {
  ...{ width: 400, height: 120, charWidth: 7, gutter: 4, version: 0, selection: null },
  anchor: { block: 50, row: 0 },
  layoutOf: () => null,
  lastBlock: 99,
  extent: 100 * BLOCK,
  goingTo: null,
  index: { before: () => null, counted: 0, total: null, counting: true },
  ...{ onAnchor: nothing, onScroll: nothing, onOffset: nothing },
  ...{ onSelection: nothing, onCopy: nothing, onSelectAll: nothing },
};

it.each([
  ['the block it is at', null, 50],
  ['the offset it goes to', 50.9 * BLOCK, 50.9],
])('the thumb stands for %s', (_, goingTo, percent) => {
  const { container } = render(<TextView {...props} goingTo={goingTo} />);
  const thumb = container.querySelector<HTMLElement>(`.${styles.thumb}`);
  const { top = '', height = '' } = thumb?.style ?? {};
  expect(parseFloat(top) / (120 - parseFloat(height))).toBeCloseTo(percent / 100, 3);
});
