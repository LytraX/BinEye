import { useRef } from 'react';
import { act, render } from '@testing-library/react';
import { useDialogStore } from '@shared/ui/dialog-system/store';
import { useMenuCommand } from './app-menu';
import { useDrawnTool } from './drawn-tool';

const host = globalThis as { __appMenu?: jest.Mock };
const run = jest.fn();
const press = (command: string) =>
  act(() => void window.dispatchEvent(new CustomEvent('bineye-menu', { detail: command })));

function Closes({ disabled }: { disabled?: boolean }) {
  useMenuCommand('close', run, { disabled });
  return null;
}

beforeEach(() => {
  run.mockClear();
  host.__appMenu = jest.fn(() => Promise.resolve());
});
afterEach(() => {
  delete host.__appMenu;
});

it('tells the host what can act, and runs what the host asks for once', () => {
  const { rerender, unmount } = render(<Closes />);
  expect(host.__appMenu).toHaveBeenLastCalledWith(false, true);
  press('close');
  press('settings');
  expect(run).toHaveBeenCalledTimes(1);

  rerender(<Closes disabled />);
  expect(host.__appMenu).toHaveBeenLastCalledWith(false, false);
  press('close');
  expect(run).toHaveBeenCalledTimes(1);

  rerender(<Closes />);
  unmount();
  expect(host.__appMenu).toHaveBeenLastCalledWith(false, false);
});

it('a tool that comes in the place of another keeps its own', () => {
  const first = render(<Closes />);
  const second = render(<Closes />);
  first.unmount();
  expect(host.__appMenu).toHaveBeenLastCalledWith(false, true);
  second.unmount();
});

it('a tool drawn unseen has no part in it, until it shows', () => {
  function Tool({ under }: { under: boolean }) {
    const row = useRef<HTMLDivElement>(null);
    useMenuCommand('close', run, { where: row });
    return (
      <div aria-hidden={under || undefined}>
        <div ref={row} />
      </div>
    );
  }
  act(() => useDrawnTool.setState({ tool: 'words' }));
  const { rerender } = render(<Tool under />);
  press('close');
  expect(run).not.toHaveBeenCalled();
  rerender(<Tool under={false} />);
  act(() => useDrawnTool.setState({ tool: null }));
  press('close');
  expect(run).toHaveBeenCalledTimes(1);
});

it('does nothing behind a dialog', () => {
  render(<Closes />);
  act(() => useDialogStore.getState().openDialog({ title: 'Save?', content: '' }));
  press('close');
  expect(run).not.toHaveBeenCalled();
  act(() => useDialogStore.getState().closeDialog());
});
