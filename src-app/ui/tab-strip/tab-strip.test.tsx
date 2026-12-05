/**
 * The strip's tab buttons: a tab not pinned has its pin and its close button; a pinned one a pin
 * in place of its close button, that unpins, and it still closes by a middle click. A tab's
 * description is in its name.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { TabStrip, type TabStripItem } from './tab-strip';

const tabs: TabStripItem[] = [
  { id: 'a', title: 'Text', description: 'Gunzip', pinned: true },
  { id: 'b', title: 'Text', description: 'Base64 decode', temporary: true },
];

function setup() {
  const calls = {
    pin: jest.fn(),
    unpin: jest.fn(),
    close: jest.fn(),
    activate: jest.fn(),
  };
  const { container } = render(
    <TabStrip
      tabs={tabs}
      activeId="b"
      onActivate={calls.activate}
      onClose={calls.close}
      onPin={calls.pin}
      onUnpin={calls.unpin}
      label="Monitors"
      temporaryLabel="temporary"
      closeLabel="Close tab"
      pinLabel="Pin tab"
      unpinLabel="Unpin tab"
    />
  );
  const tab = (id: string) => container.querySelector(`[data-tab-id="${id}"]`) as HTMLElement;
  return { calls, tab };
}

it('gives a pinned tab a pin that unpins, in place of its close button', () => {
  const { calls, tab } = setup();
  expect(tab('a').querySelector('[data-tab-close]')).toBeNull();
  expect(tab('a').querySelector('[data-tab-pin]')).toBeNull();
  fireEvent.click(tab('a').querySelector('[data-tab-unpin]') as HTMLElement);
  expect(calls.unpin).toHaveBeenCalledWith('a');
  expect(calls.activate).not.toHaveBeenCalled();
  // Closed by a middle click
  fireEvent.mouseUp(tab('a'), { button: 1 });
  expect(calls.close).toHaveBeenCalledWith('a');
});

it('gives a tab not pinned its pin and its close button', () => {
  const { calls, tab } = setup();
  expect(tab('b').querySelector('[data-tab-unpin]')).toBeNull();
  fireEvent.click(tab('b').querySelector('[data-tab-pin]') as HTMLElement);
  expect(calls.pin).toHaveBeenCalledWith('b');
  fireEvent.click(tab('b').querySelector('[data-tab-close]') as HTMLElement);
  expect(calls.close).toHaveBeenCalledWith('b');
  expect(calls.activate).not.toHaveBeenCalled();
});

it('names a tab with its description, and shows the description after the title', () => {
  const { tab } = setup();
  expect(screen.getByRole('tab', { name: 'Text, Gunzip' })).toBe(tab('a'));
  expect(screen.getByRole('tab', { name: 'Text, Base64 decode, temporary' })).toBe(tab('b'));
  expect(tab('b').querySelector('[data-tab-description]')?.textContent).toBe('Base64 decode');
});
