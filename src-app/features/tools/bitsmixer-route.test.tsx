/**
 * BitsMixer's route (task 148): shown at once when its chunk came early, else when it comes,
 * without Suspense (React 19 holds a boundary's content until its fallback has shown 300 ms).
 */
import { act, render, screen } from '@testing-library/react';

jest.mock('@features/tools/bitsmixer/bitsmixer', () => ({
  __esModule: true,
  default: () => <p>the BitsMixer tool</p>,
}));

describe('BitsMixer’s route', () => {
  it('shows the tool when its chunk comes, and at once the next time', async () => {
    const { BitsMixerRoute, loadBitsMixer } = await import('./bitsmixer-route');
    const first = render(<BitsMixerRoute />);
    expect(screen.queryByText('the BitsMixer tool')).toBeNull();
    await act(async () => {
      await loadBitsMixer();
    });
    expect(screen.getByText('the BitsMixer tool')).toBeInTheDocument();
    first.unmount();
    // Loaded: the first render has it, nothing waits
    render(<BitsMixerRoute />);
    expect(screen.getByText('the BitsMixer tool')).toBeInTheDocument();
  });

  it('loads the chunk once', async () => {
    const { loadBitsMixer } = await import('./bitsmixer-route');
    expect(loadBitsMixer()).toBe(loadBitsMixer());
  });
});
