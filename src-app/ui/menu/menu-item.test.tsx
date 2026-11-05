import { render } from '@testing-library/react';
import { MenuItem } from './menu-item';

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
});
