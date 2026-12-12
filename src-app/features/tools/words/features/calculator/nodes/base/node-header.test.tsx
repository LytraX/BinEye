import '@i18n';
import { act, render } from '@testing-library/react';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { useCalculatorStore } from '@/words/stores/calculator-store';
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
});
