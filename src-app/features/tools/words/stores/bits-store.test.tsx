import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { BitsStoreProvider, useBitsStore } from './bits-store';

// jest.mock('superjson');

function TestComponent() {
  const revision = useBitsStore(s => s.revision);
  const hasHorizontalScroll = useBitsStore(s => s.hasHorizontalScroll);
  return (
    <div>
      <span data-testid="revision">{revision}</span>
      <span data-testid="hasHorizontalScroll">{hasHorizontalScroll ? 'true' : 'false'}</span>
    </div>
  );
}

describe('BitsStore context/provider', () => {
  it('provides default values', () => {
    render(
      <BitsStoreProvider>
        <TestComponent />
      </BitsStoreProvider>
    );
    expect(screen.getByTestId('revision')).toHaveTextContent('0');
    expect(screen.getByTestId('hasHorizontalScroll')).toHaveTextContent('false');
  });
});
