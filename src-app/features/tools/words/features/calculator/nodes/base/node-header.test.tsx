import '@i18n';
import { createPortal } from 'react-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { useEditPopperStore } from '@ui/edit-popper/edit-popper-store';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { useDocumentStore } from '@/words/stores/document-store';
import { parseFixture } from '@/words/stores/format-test-utils';
import { NodeHeader } from './node-header';

const noop = () => undefined;

function headerProps(nodeId: string) {
  return {
    nodeId,
    backgroundColor: '#000',
    textColor: '#fff',
    spacePressed: false,
    onDragStart: noop,
    onMorePress: noop,
    children: 'Title',
  };
}

/** The More button: the header's first button */
function moreButton(container: HTMLElement) {
  return container.querySelector('[data-header-action=more]') as HTMLElement;
}

describe('Words NodeHeader', () => {
  afterEach(() => act(() => useCalculatorStore.getState().hideMoreMenu()));

  it('passes whether the calculator store’s open More menu is this node’s', () => {
    const { container } = render(
      <>
        <div data-testid="a">
          <NodeHeader {...headerProps('a')} />
        </div>
        <div data-testid="b">
          <NodeHeader {...headerProps('b')} />
        </div>
      </>
    );
    const [a, b] = Array.from(container.querySelectorAll<HTMLElement>('[data-testid]'));
    expect(moreButton(a)).toHaveAttribute('aria-expanded', 'false');
    expect(moreButton(b)).toHaveAttribute('aria-expanded', 'false');

    act(() =>
      useCalculatorStore
        .getState()
        .showMoreMenu(document.body, { id: 'b', x: 0, y: 0 } as CalculatorNode)
    );
    expect(moreButton(a)).toHaveAttribute('aria-expanded', 'false');
    expect(moreButton(b)).toHaveAttribute('aria-expanded', 'true');

    act(() => useCalculatorStore.getState().hideMoreMenu());
    expect(moreButton(b)).toHaveAttribute('aria-expanded', 'false');
  });

  it('a double-click on the title names a node whose kind has a name, and no other', () => {
    useDocumentStore.getState().load(parseFixture('edge-cases/v2-names.words.bineye'));
    useCalculatorStore.getState().setSheet('calculatorA');
    const editor = () => useEditPopperStore.getState();
    const doubleClick = (id: string) => {
      const { unmount } = render(
        <div id={`calc-node-${id}`}>
          <NodeHeader {...headerProps(id)} />
        </div>
      );
      fireEvent.doubleClick(screen.getByText('Title'));
      return unmount;
    };

    for (const id of ['add', 'link']) {
      const unmount = doubleClick(id);
      expect(editor().open).toBe(false);
      unmount();
    }

    doubleClick('plain');
    expect(editor()).toMatchObject({ value: '', placeholder: 'Switch', takesOnLeave: true });
    let answer: unknown;
    act(() => void (answer = editor().onConfirm?.('Result')));
    expect(answer).toEqual({
      valid: false,
      error: 'Another node on this sheet is named “Result”.',
    });
    act(() => void (answer = editor().onConfirm?.('Enable')));
    expect(answer).toEqual({ valid: true });
    expect(useCalculatorStore.getState().sheetId).toBe('calculatorA');
    act(() => editor().onClose?.());
    expect(editor().open).toBe(false);
  });

  it('a double-click in a popover of the header names nothing', () => {
    useDocumentStore.getState().load(parseFixture('edge-cases/v2-names.words.bineye'));
    useCalculatorStore.getState().setSheet('calculatorA');
    render(
      <div id="calc-node-plain">
        <NodeHeader {...headerProps('plain')}>
          Title
          {createPortal(<p>What it says</p>, document.body)}
        </NodeHeader>
      </div>
    );
    fireEvent.doubleClick(screen.getByText('What it says'));
    expect(useEditPopperStore.getState().open).toBe(false);
    fireEvent.doubleClick(screen.getByText('Title'));
    expect(useEditPopperStore.getState().open).toBe(true);
    act(() => useEditPopperStore.getState().onClose?.());
  });
});
