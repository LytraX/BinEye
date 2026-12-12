import { act, renderHook } from '@testing-library/react';
import { requestRename, useRenameAsked } from './rename-request';

describe('a rename request', () => {
  it('opens the rename once, and never on a node drawn again later', () => {
    const rename = jest.fn();
    const first = renderHook(() => useRenameAsked('c1', rename));
    act(() => requestRename('c1'));
    expect(rename).toHaveBeenCalledTimes(1);
    first.rerender();
    expect(rename).toHaveBeenCalledTimes(1);
    // The level left: the node goes; opened again (or another chain's port c1): it's drawn anew
    first.unmount();
    const again = renderHook(() => useRenameAsked('c1', rename));
    again.rerender();
    expect(rename).toHaveBeenCalledTimes(1);
    // A new request is taken
    act(() => requestRename('c1'));
    expect(rename).toHaveBeenCalledTimes(2);
    again.unmount();
  });

  it('leaves another node’s request alone', () => {
    const rename = jest.fn();
    const { unmount } = renderHook(() => useRenameAsked('c2', rename));
    act(() => requestRename('c1'));
    expect(rename).not.toHaveBeenCalled();
    unmount();
  });
});
