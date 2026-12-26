/**
 * The side panel and the tab strip: controlled components any tool can use (they import nothing
 * of a tool), driven by their owner through their props.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { SidePanel } from './side-panel';
import { TabStrip, type TabStripItem } from '@ui/tab-strip';

// The strip's overlay scrollbar watches sizes; the test page has no layout to watch
beforeAll(() => {
  window.ResizeObserver ??= class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  } as unknown as typeof ResizeObserver;
});

/** The panel and its owner's toggle (a toolbar's button), which asks for the focus from the keys */
function Panel({ onWidth }: { onWidth?: (w: number) => void }) {
  const [open, setOpen] = useState(false);
  const [ask, setAsk] = useState(0);
  const [width, setWidth] = useState(480);
  return (
    <div style={{ display: 'flex' }}>
      <button
        onClick={e => {
          setOpen(!open);
          if (!open && e.detail === 0) setAsk(n => n + 1);
        }}
      >
        Toggle
      </button>
      <SidePanel
        open={open}
        focusAsk={ask}
        width={width}
        onWidthChange={w => {
          setWidth(w);
          onWidth?.(w);
        }}
        min={280}
        max={1200}
        defaultWidth={480}
        label="Monitors"
        resizeLabel="Resize"
      >
        <button data-side-panel-focus>inside</button>
      </SidePanel>
    </div>
  );
}

describe('the side panel', () => {
  it('takes no room closed, opens with the focus inside when asked, and resizes by the keys', () => {
    const widths: number[] = [];
    const { container } = render(<Panel onWidth={w => widths.push(w)} />);
    expect(container.querySelector('aside')).toBeNull();
    const toggle = screen.getByRole('button', { name: 'Toggle' });
    // Opened by the pointer: the focus stays where it is
    fireEvent.click(toggle, { detail: 1 });
    expect(screen.getByText('inside')).toBeTruthy();
    expect(document.activeElement).not.toBe(screen.getByText('inside'));
    fireEvent.click(toggle, { detail: 1 });
    expect(container.querySelector('aside')).toBeNull();
    // Opened from the keys: the focus goes in
    fireEvent.click(toggle, { detail: 0 });
    expect(document.activeElement?.textContent).toBe('inside');
    const edge = screen.getByRole('separator', { name: 'Resize' });
    // The edge is on the panel's start side: Left widens it
    fireEvent.keyDown(edge, { key: 'ArrowLeft' });
    fireEvent.keyDown(edge, { key: 'End' });
    fireEvent.doubleClick(edge);
    expect(widths).toEqual([496, 1200, 480]);
  });
});

const TABS: TabStripItem[] = [
  { id: 'a', title: 'Hex' },
  { id: 'b', title: 'Text' },
  { id: 'c', title: 'Tree', temporary: true },
];

describe('the tab strip', () => {
  it('Ctrl and the wheel over it do nothing, as there is no sheet under the pointer', () => {
    render(<Panel onWidth={() => undefined} />);
    for (let opened = 0; opened < 2; opened++) {
      fireEvent.click(screen.getByRole('button', { name: 'Toggle' }));
      const inside = screen.getByText('inside');
      expect(fireEvent.wheel(inside, { deltaY: 40, ctrlKey: true })).toBe(false);
      expect(fireEvent.wheel(inside, { deltaY: 40 })).toBe(true);
      fireEvent.click(screen.getByRole('button', { name: 'Toggle' }));
    }
  });

  it('asks its owner for every change: activate, close, pin, menu', () => {
    const calls: string[] = [];
    render(
      <TabStrip
        tabs={TABS}
        activeId="b"
        onActivate={id => calls.push(`activate ${id}`)}
        onClose={id => calls.push(`close ${id}`)}
        onPin={id => calls.push(`pin ${id}`)}
        onMenu={id => calls.push(`menu ${id}`)}
        label="Tabs"
        temporaryLabel="temporary"
        closeLabel="Close tab"
      />
    );
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map(t => t.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false']);
    // One tab in the page's Tab order: the active one
    expect(tabs.map(t => t.tabIndex)).toEqual([-1, 0, -1]);
    expect(tabs[2].getAttribute('aria-label')).toBe('Tree, temporary');
    fireEvent.click(tabs[0]);
    fireEvent.doubleClick(tabs[0]);
    fireEvent.doubleClick(tabs[2]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Close tab' })[1]);
    fireEvent.contextMenu(tabs[1]);
    fireEvent.keyDown(tabs[1], { key: 'End' });
    expect(document.activeElement).toBe(tabs[2]);
    fireEvent.keyDown(tabs[2], { key: 'Enter' });
    fireEvent.keyDown(tabs[2], { key: 'Delete' });
    fireEvent.keyDown(tabs[2], { key: 'F10', shiftKey: true });
    fireEvent.keyDown(tabs[2], { key: 'Home' });
    expect(document.activeElement).toBe(tabs[0]);
    expect(calls).toEqual([
      'activate a',
      'pin c',
      'close b',
      'menu b',
      'activate c',
      'close c',
      'menu c',
    ]);
  });
});

describe('tool-agnostic', () => {
  it('neither component imports a tool', () => {
    for (const file of [
      'side-panel.tsx',
      'index.ts',
      '../tab-strip/tab-strip.tsx',
      '../tab-strip/index.ts',
    ]) {
      const text = readFileSync(join(__dirname, file), 'utf8');
      const imports = [...text.matchAll(/from '([^']+)'/g)].map(m => m[1]);
      for (const spec of imports) {
        expect({ file, spec, tool: /bitsmixer|@features|@\/|tools\//i.test(spec) }).toEqual({
          file,
          spec,
          tool: false,
        });
      }
    }
  });
});
