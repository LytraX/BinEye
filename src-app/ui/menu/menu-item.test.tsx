import { render, screen } from '@testing-library/react';
import { MenuItem } from './menu-item';
import { ContextMenu } from './index';

// The symbol column of the palette menus (GATES.md, "Menus and toolbar"): only items that pass
// a symbol change; every other menu item renders exactly as before.
describe('MenuItem', () => {
  it('renders an item without a symbol as before: the label span, then the shortcut row', () => {
    const { container } = render(<MenuItem label="Copy all values" shortcut={['Ctrl', 'C']} />);
    const item = container.querySelector('div') as HTMLElement;
    // The first child is still the label: no column appears before it
    expect(item.children).toHaveLength(2);
    expect(item.children[0].tagName).toBe('SPAN');
    expect(item.children[0].textContent).toBe('Copy all values');
    expect(item.children[1].textContent).toContain('Ctrl');
    expect(container.querySelector('svg')).toBeNull();
  });

  it('draws the symbol before the label when an item has one', () => {
    const { container } = render(<MenuItem label="Add" symbol={<span>ADD</span>} />);
    const item = container.querySelector('div') as HTMLElement;
    expect(item.children).toHaveLength(3);
    expect(item.children[0].textContent).toBe('ADD'); // the symbol column
    expect(item.children[1].textContent).toBe('Add'); // the name, after it
  });

  // Task 160 fix 1: what a menu draws is SVG, coloured by the menu's own tokens — never a text
  // glyph a platform may render as a colour emoji.
  describe('the submenu arrow and the tick column (task 160 fix 1)', () => {
    it('draws the submenu arrow as an SVG chevron, never as a text glyph', () => {
      const { container } = render(
        <MenuItem label="Input side" detail="Left">
          <MenuItem label="Top" checked={false} onAction={jest.fn()} />
        </MenuItem>
      );
      expect(container.textContent).not.toContain('\u25B6'); // the old text arrow
      // Just the row's own arrow: the submenu's items are not rendered until it is hovered
      const arrows = container.querySelectorAll('svg');
      expect(arrows).toHaveLength(1);
      expect(arrows[0].getAttribute('width')).toBe('13');
    });

    it('ticks a checked item with an SVG check before the label', () => {
      const { container } = render(<MenuItem label="Left" checked reserveTick />);
      const item = container.querySelector('div') as HTMLElement;
      expect(item.children).toHaveLength(3); // the tick column, the label, the shortcut row
      expect(item.children[0].querySelector('svg')).not.toBeNull(); // the check
      expect(item.children[1].textContent).toBe('Left');
    });

    it('holds the tick column for every item of a group where any item can be ticked', () => {
      const anchor = document.createElement('div');
      document.body.appendChild(anchor);
      render(
        <ContextMenu anchorEl={anchor} open onClose={jest.fn()}>
          <ContextMenu.Item label="Top" checked={false} onAction={jest.fn()} />
          <ContextMenu.Item label="Left" checked onAction={jest.fn()} />
          <ContextMenu.Item label="No tick here" onAction={jest.fn()} />
        </ContextMenu>
      );
      const row = (label: string) => screen.getByText(label).parentElement as HTMLElement;
      // The checked item wears the check; each sibling holds an empty column in the same place,
      // so the labels of the whole group line up ticked or not
      expect(row('Left').children[0].querySelector('svg')).not.toBeNull();
      for (const label of ['Top', 'No tick here']) {
        expect(row(label).children[0].tagName).toBe('SPAN');
        expect(row(label).children[0].querySelector('svg')).toBeNull();
        expect(row(label).children[1].textContent).toBe(label); // the label, after the column
      }
      document.body.removeChild(anchor);
    });

    it('leaves a group without ticks exactly as it was: no column, no check', () => {
      const { container } = render(<MenuItem label="Copy" onAction={jest.fn()} />);
      expect(container.querySelector('svg')).toBeNull();
      const item = container.querySelector('div') as HTMLElement;
      expect(item.children[0].textContent).toBe('Copy');
    });
  });
});
