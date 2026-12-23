/**
 * The settings screen's switch (setting-switch.tsx): a switch with its state and its name, flipped
 * by a click on it or on its row's label
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { SettingRow } from './setting-row';
import { SettingSwitch } from './setting-switch';

describe('SettingSwitch', () => {
  it('is a switch with its state, flipped by a click', () => {
    const onChange = jest.fn();
    const { rerender } = render(
      <SettingSwitch checked label="Drag moves the sheet" onChange={onChange} />
    );
    const sw = screen.getByRole('switch', { name: 'Drag moves the sheet' });
    expect(sw).toBeChecked();
    fireEvent.click(sw);
    expect(onChange).toHaveBeenCalledWith(false);
    rerender(<SettingSwitch checked={false} label="Drag moves the sheet" onChange={onChange} />);
    expect(sw).not.toBeChecked();
  });

  it("flips from its row's label", () => {
    const onChange = jest.fn();
    render(
      <SettingRow
        label="Converters"
        hint="A hint"
        control={<SettingSwitch checked={false} label="Converters" onChange={onChange} />}
      />
    );
    fireEvent.click(screen.getByText('Converters'));
    expect(onChange).toHaveBeenCalledWith(true);
  });
});
