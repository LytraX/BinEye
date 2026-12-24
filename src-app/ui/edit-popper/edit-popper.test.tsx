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

  it.each([
    [true, 'takes'],
    [undefined, 'drops'],
  ])('left by a press elsewhere (takesOnLeave %s) %s the text', async (takesOnLeave, does) => {
    const anchor = document.body.appendChild(document.createElement('div'));
    const onConfirm = jest.fn((text: string) =>
      text === 'long' ? ({ valid: false, error: 'Too long' } as const) : ({ valid: true } as const)
    );
    render(<EditPopper />);
    const { openPopper } = useEditPopperStore.getState();
    const onClose = jest.fn();
    act(() => openPopper({ anchorEl: anchor, takesOnLeave, onConfirm, onClose }));
    const field = screen.getByRole('textbox');
    // The click-away listener hears nothing in the task that opened it
    await act(() => new Promise(done => setTimeout(done)));
    const press = (element: Element) => {
      fireEvent.pointerDown(element);
      fireEvent.mouseUp(element);
      fireEvent.click(element);
    };
    press(field);
    expect(useEditPopperStore.getState().open).toBe(true);
    if (does === 'takes') {
      fireEvent.change(field, { target: { value: 'long' } });
      press(document.body);
      expect(screen.getByText('Too long')).toBeTruthy();
      expect(document.activeElement).toBe(field);
      onConfirm.mockClear();
    }
    fireEvent.change(field, { target: { value: 'typed' } });
    press(document.body);
    expect(onConfirm.mock.calls).toEqual(does === 'takes' ? [['typed']] : []);
    expect(useEditPopperStore.getState().open).toBe(false);
    anchor.remove();
  });

  it('takes the text as the press is let go: nothing moves under it, and its click comes after', async () => {
    const anchor = document.body.appendChild(document.createElement('div'));
    const heard: string[] = [];
    const onConfirm = (text: string) => void heard.push(text);
    render(<EditPopper />);
    const { openPopper } = useEditPopperStore.getState();
    act(() => openPopper({ anchorEl: anchor, takesOnLeave: true, onConfirm, onClose: jest.fn() }));
    await act(() => new Promise(done => setTimeout(done)));
    const field = screen.getByRole('textbox');
    fireEvent.change(field, { target: { value: 'typed' } });
    // A press in the field, let go outside it, selects its text
    fireEvent.pointerDown(field);
    fireEvent.mouseUp(document.body);
    expect(useEditPopperStore.getState().open).toBe(true);
    const page = anchor.appendChild(document.createElement('button'));
    page.addEventListener('mouseup', () => heard.push('let go'));
    fireEvent.pointerDown(page);
    fireEvent.mouseDown(page);
    expect(heard).toEqual([]);
    fireEvent.mouseUp(page);
    expect(heard).toEqual(['typed', 'let go']);
    expect(useEditPopperStore.getState().open).toBe(false);
    anchor.remove();
  });

  it('gives no text to what isn’t shown any more', async () => {
    const anchor = document.body.appendChild(document.createElement('div'));
    const onConfirm = jest.fn();
    render(<EditPopper />);
    const { openPopper } = useEditPopperStore.getState();
    act(() => openPopper({ anchorEl: anchor, takesOnLeave: true, onConfirm, onClose: jest.fn() }));
    await act(() => new Promise(done => setTimeout(done)));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'typed' } });
    anchor.remove();
    fireEvent.pointerDown(document.body);
    fireEvent.click(document.body);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(useEditPopperStore.getState().open).toBe(false);
  });

  it('closes on a press that takes its anchor away, also with a text that is refused', async () => {
    const anchor = document.body.appendChild(document.createElement('div'));
    const onConfirm = () => ({ valid: false, error: 'Too long' }) as const;
    render(<EditPopper />);
    act(() =>
      useEditPopperStore
        .getState()
        .openPopper({ anchorEl: anchor, takesOnLeave: true, onConfirm, onClose: jest.fn() })
    );
    await act(() => new Promise(done => setTimeout(done)));
    fireEvent.pointerDown(document.body);
    anchor.remove();
    fireEvent.click(document.body);
    expect(useEditPopperStore.getState().open).toBe(false);
  });
});
