import { act, fireEvent, render, screen } from '@testing-library/react';
import { EditPopper } from './edit-popper';
import { useEditPopperStore } from './edit-popper-store';

describe('the edit popper', () => {
  afterEach(() => act(() => useEditPopperStore.getState().closePopper()));

  it.each(['Enter', 'Escape'])('leaves the %s of an input method to it', key => {
    const anchor = document.body.appendChild(document.createElement('div'));
    const onConfirm = jest.fn(() => ({ valid: true }) as const);
    const onClose = jest.fn();
    render(<EditPopper />);
    act(() =>
      useEditPopperStore.getState().openPopper({
        anchorEl: anchor,
        defaultValue: 'かぎ',
        onConfirm,
        onClose,
      })
    );
    const field = screen.getByRole('textbox');
    const taken = fireEvent.keyDown(field, { key, isComposing: true });
    expect(taken).toBe(true);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(useEditPopperStore.getState().open).toBe(true);

    fireEvent.keyDown(field, { key });
    expect(onConfirm).toHaveBeenCalledTimes(key === 'Enter' ? 1 : 0);
    expect(useEditPopperStore.getState().open).toBe(false);
    anchor.remove();
  });
});
