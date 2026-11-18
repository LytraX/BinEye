import { act, render } from '@testing-library/react';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { NodeHeader as CanvasNodeHeader } from '@features/node-canvas/nodes/node-header';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { NodeHeader } from './node-header';

// Every CSS module maps to one stub (jest.config.ts); here it names each class after its key, so
// the More button's pressed state (`buttonActive`) can be seen
jest.mock('@features/node-canvas/nodes/node-header.module.scss', () => ({
  __esModule: true,
  default: new Proxy({}, { get: (_target, key) => (typeof key === 'string' ? key : undefined) }),
}));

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
  return container.querySelector('span.button') as HTMLElement;
}

describe('node canvas NodeHeader', () => {
  it('shows the More button pressed while the node’s menu is open (the prop)', () => {
    const { container, rerender } = render(
      <CanvasNodeHeader {...headerProps('a')} moreMenuOpen={false} />
    );
    expect(moreButton(container).className).not.toContain('buttonActive');
    rerender(<CanvasNodeHeader {...headerProps('a')} moreMenuOpen />);
    expect(moreButton(container).className).toContain('buttonActive');
  });
});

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
    expect(moreButton(a).className).not.toContain('buttonActive');
    expect(moreButton(b).className).not.toContain('buttonActive');

    act(() =>
      useCalculatorStore
        .getState()
        .showMoreMenu(document.body, { id: 'b', x: 0, y: 0 } as CalculatorNode)
    );
    expect(moreButton(a).className).not.toContain('buttonActive');
    expect(moreButton(b).className).toContain('buttonActive');

    act(() => useCalculatorStore.getState().hideMoreMenu());
    expect(moreButton(b).className).not.toContain('buttonActive');
  });
});
