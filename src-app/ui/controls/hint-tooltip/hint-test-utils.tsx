import { act, fireEvent, render, screen } from '@testing-library/react';
import { useTooltipSettings } from '@utils/store/tooltip-settings';
import { HintHost, HELP_DELAY_MS } from './index';

export function anchorText(element: Element, enabled = true) {
  jest.useFakeTimers();
  const host = render(<HintHost />);
  try {
    act(() => useTooltipSettings.setState({ showTooltips: enabled }));
    const existing = screen.queryAllByRole('tooltip');
    fireEvent.mouseOver(element);
    act(() => void jest.advanceTimersByTime(HELP_DELAY_MS));
    return screen.queryAllByRole('tooltip').find(t => !existing.includes(t))?.textContent;
  } finally {
    fireEvent.mouseLeave(element);
    host.unmount();
    useTooltipSettings.setState({ showTooltips: true });
    jest.useRealTimers();
  }
}
