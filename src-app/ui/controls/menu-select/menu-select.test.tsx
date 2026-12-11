/**
 * The dropdown on the app's menu (menu-select.tsx): the chosen option checked, a value off the
 * options shown as an extra checked item, a pick of the chosen option changing nothing.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { MenuSelect } from './menu-select';

const OPTIONS = [
  { value: 0, label: 'None' },
  { value: 4, label: 'Four' },
  { value: 16, label: 'Sixteen' },
];

function renderSelect(value: number, onChange = jest.fn()) {
  render(
    <MenuSelect
      options={OPTIONS}
      value={value}
      label="Size"
      otherLabel={v => `${v} (set elsewhere)`}
      onChange={onChange}
    />
  );
  return onChange;
}

const items = () =>
  screen
    .getAllByRole('menuitemcheckbox')
    .map(e => `${e.textContent}${e.getAttribute('aria-checked') === 'true' ? '*' : ''}`);

describe('MenuSelect', () => {
  it('names itself with its label and its value, and checks the chosen option', () => {
    renderSelect(4);
    fireEvent.click(screen.getByRole('button', { name: 'Size: Four' }));
    expect(items()).toEqual(['None', 'Four*', 'Sixteen']);
  });

  it('shows a value off the options as an extra item, checked', () => {
    renderSelect(10);
    fireEvent.click(screen.getByRole('button', { name: 'Size: 10 (set elsewhere)' }));
    expect(items()).toEqual(['None', 'Four', 'Sixteen', '10 (set elsewhere)*']);
  });

  it('reports a pick of another option, and nothing for the chosen one', () => {
    const onChange = renderSelect(4);
    fireEvent.click(screen.getByRole('button', { name: 'Size: Four' }));
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: /Four/ }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Size: Four' }));
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: /None/ }));
    expect(onChange).toHaveBeenCalledWith(0);
  });
});
