import '@i18n';
import { fireEvent, render, screen } from '@testing-library/react';
import { FORMAT, type RecordItem } from '@shared/tools/bitsmixer/record/record';
import { TreeView, type TreeViewProps } from './tree-view';
import { openNode } from '../tree-rows';
import type { RecordView } from '../use-record';

const item: RecordItem = {
  kind: 'number',
  flags: 0,
  style: 0,
  format: FORMAT.json,
  offset: 0,
  length: 1,
  count: 0,
  first: 0,
  keyDelta: 0,
  keyLength: 0,
  keyOffset: 0,
  attrs: 0,
};

function show(top: number, selected: number[] | null = [0]) {
  const record: RecordView = {
    trailer: null,
    item: () => item,
    rawItem: () => item,
    bytes: () => Uint8Array.of(49),
    want: jest.fn(),
    read: jest.fn(),
    error: null,
    notRecord: false,
    stale: false,
    version: 1,
    epoch: 1,
    comments: null,
    wantComments: jest.fn(),
  };
  const props: TreeViewProps = {
    root: openNode(0, 100, 1),
    record,
    top,
    selected,
    width: 340,
    height: 100,
    onSelect: jest.fn(),
    onToggle: jest.fn(),
    onTop: jest.fn(),
    onPin: jest.fn(),
    onCopy: jest.fn(),
    onRowMenu: jest.fn(),
  };
  const { container } = render(<TreeView {...props} />);
  const tree = container.querySelector('[data-bm-tree-view]') as HTMLElement;
  return { tree, props };
}

it('opens and copies the selected item after its row scrolls out of view', () => {
  const { tree, props } = show(20);
  expect(tree.querySelector('[data-bm-tree-path="0"]')).toBeNull();
  fireEvent.keyDown(tree, { key: 'c', ctrlKey: true });
  expect(props.onCopy).toHaveBeenCalledWith(
    expect.objectContaining({ path: [0] }),
    item,
    expect.objectContaining({ anchor: tree })
  );
  fireEvent.keyDown(tree, { key: 'F10', shiftKey: true });
  expect(props.onRowMenu).toHaveBeenCalledWith(
    expect.objectContaining({ path: [0] }),
    item,
    expect.anything(),
    expect.objectContaining({ anchor: tree })
  );
});

it('leaves Ctrl+C to the sheet while no row is selected, and is marked while one is', () => {
  const none = show(0, null);
  expect(fireEvent.keyDown(none.tree, { key: 'c', ctrlKey: true })).toBe(true);
  expect(none.props.onCopy).not.toHaveBeenCalled();
  expect(none.tree).not.toHaveAttribute('data-part-selected');
  const one = show(0);
  expect(fireEvent.keyDown(one.tree, { key: 'c', ctrlKey: true })).toBe(false);
  expect(one.tree).toHaveAttribute('data-part-selected');
});

it('navigates and copies from a pin button inside the Tree', () => {
  const { tree, props } = show(0);
  const pin = tree.querySelector('[data-bm-tree-pin="0"]') as HTMLButtonElement;
  expect(screen.getAllByRole('button', { name: 'pin' })).toContain(pin);
  fireEvent.click(pin);
  fireEvent.keyDown(pin, { key: 'ArrowDown' });
  expect(props.onPin).toHaveBeenCalled();
  expect(props.onSelect).toHaveBeenCalledWith([1]);
  fireEvent.keyDown(pin, { key: 'c', ctrlKey: true });
  expect(props.onCopy).toHaveBeenCalled();
});
