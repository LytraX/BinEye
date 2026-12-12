import { useRef } from 'react';
import { fireEvent, render } from '@testing-library/react';
import { NodeCanvasEngineProvider } from '../engine/engine-context';
import { BaseNode } from './base-node';
import { NodeShell } from './node-shell';

function ParameterNode() {
  const label = useRef<HTMLSpanElement>(null);
  return (
    <NodeShell node={{ id: 'op', x: 0, y: 0 }}>
      <BaseNode
        nodeId="op"
        spacePressed={false}
        connectionDefinitions={[
          {
            id: 'param',
            type: 'receiver',
            x: 0,
            y: 0.5,
            positionMode: 'anchor',
            anchorId: 'label',
          },
        ]}
        anchorRefs={new Map([['label', label]])}
        hoveredPointId={null}
        activePortKey={null}
        invalidPorts={new Set()}
        twinSockets={{ wired: new Set() }}
        onDragStart={jest.fn()}
        onConnectionMouseDown={jest.fn()}
      >
        <div data-node-canvas-port-row>
          <span ref={label}>Query</span>
          <textarea aria-label="Expression" />
        </div>
      </BaseNode>
    </NodeShell>
  );
}

it('lights the whole parameter row from either socket and clears it on exit', () => {
  const width = jest.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(300);
  const height = jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(100);
  try {
    const { container, getByText, getByRole } = render(
      <NodeCanvasEngineProvider>
        <ParameterNode />
      </NodeCanvasEngineProvider>
    );
    const row = getByRole('textbox').parentElement;
    const label = getByText('Query');
    const twin = container.querySelector('[data-point-id="param"][data-socket="twin"]');
    const side = container.querySelector('[data-point-id="param"]:not([data-socket])');
    if (!twin || !side) throw new Error('Expected both parameter sockets');
    const linked = 'data-node-canvas-port-linked';

    for (const [hovered, other] of [
      [twin, side],
      [side, twin],
    ]) {
      fireEvent.mouseEnter(hovered);
      expect(row?.hasAttribute(linked)).toBe(true);
      expect(label.hasAttribute(linked)).toBe(false);
      expect(other.hasAttribute('data-linked')).toBe(true);
      fireEvent.mouseLeave(hovered);
      expect(row?.hasAttribute(linked)).toBe(false);
    }
  } finally {
    width.mockRestore();
    height.mockRestore();
  }
});

it('raises a node before a nested editor stops the pointer event', () => {
  const raised = jest.fn();
  const stopped = jest.fn();
  const { getByRole } = render(
    <NodeCanvasEngineProvider>
      <NodeShell node={{ id: 'back', x: 0, y: 0 }} onClick={() => raised('back')}>
        <textarea
          aria-label="Text"
          onPointerDown={event => {
            stopped();
            event.stopPropagation();
          }}
        />
      </NodeShell>
      <NodeShell node={{ id: 'front', x: 40, y: 40 }} onClick={() => raised('front')}>
        <button>Front</button>
      </NodeShell>
    </NodeCanvasEngineProvider>
  );
  fireEvent.pointerDown(getByRole('textbox'));
  expect(raised).toHaveBeenCalledWith('back');
  expect(stopped).toHaveBeenCalledTimes(1);
  expect(raised.mock.invocationCallOrder[0]).toBeLessThan(stopped.mock.invocationCallOrder[0]);
});
