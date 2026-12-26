import { useState, type ReactNode } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { Popover } from './popover';

function Toggle({ name, children }: { name: string; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  return (
    <>
      <button ref={setButton} onClick={() => setOpen(o => !o)}>
        {name}
      </button>
      <Popover open={open} anchorEl={button} onDismiss={() => setOpen(false)}>
        <div data-testid={`${name}-panel`}>{children}</div>
      </Popover>
    </>
  );
}

const panel = (name: string) => screen.queryByTestId(`${name}-panel`);

describe('Popover', () => {
  it('closes the open popover when another one opens', () => {
    render(
      <>
        <Toggle name="a" />
        <Toggle name="b" />
      </>
    );
    fireEvent.click(screen.getByText('a'));
    expect(panel('a')).not.toBeNull();
    fireEvent.click(screen.getByText('b'));
    expect(panel('a')).toBeNull();
    expect(panel('b')).not.toBeNull();
    fireEvent.click(screen.getByText('b'));
    expect(panel('b')).toBeNull();
  });

  it('Ctrl and the wheel over it do nothing, as there is no sheet under the pointer', () => {
    render(<Toggle name="a" />);
    fireEvent.click(screen.getByText('a'));
    const inside = panel('a') as HTMLElement;
    expect(fireEvent.wheel(inside, { deltaY: 40, ctrlKey: true })).toBe(false);
    expect(fireEvent.wheel(inside, { deltaY: 40 })).toBe(true);
  });

  it('keeps the popovers a nested one is rendered inside', () => {
    render(
      <>
        <Toggle name="outer">
          <Toggle name="inner" />
        </Toggle>
        <Toggle name="other" />
      </>
    );
    fireEvent.click(screen.getByText('outer'));
    fireEvent.click(screen.getByText('inner'));
    expect(panel('outer')).not.toBeNull();
    expect(panel('inner')).not.toBeNull();
    fireEvent.click(screen.getByText('other'));
    expect(panel('outer')).toBeNull();
    expect(panel('inner')).toBeNull();
    expect(panel('other')).not.toBeNull();
  });
});
