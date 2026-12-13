import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router';
import { VscodeNavigation } from './vscode-navigation';
import { useVscodeHostStore } from './host';

jest.mock('./host', () => {
  const { create } = jest.requireActual('zustand');
  return { useVscodeHostStore: create(() => ({ status: 'waiting' })) };
});

/** leaves the Words tool for a help page, as the app's links do */
function GoToHelp() {
  const navigate = useNavigate();
  return <button onClick={() => navigate('/help/windows-install')}>to the help</button>;
}

function renderWebview() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <VscodeNavigation />
      <GoToHelp />
      <Routes>
        <Route path="/" element={<p>at the index</p>} />
        <Route path="/tools/words" element={<p>at the Words tool</p>} />
        <Route path="/tools/bitsmixer" element={<p>at BitsMixer</p>} />
        <Route path="/help/windows-install" element={<p>at the help</p>} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  useVscodeHostStore.setState({ status: 'waiting' });
});

describe('VscodeNavigation', () => {
  it('follows the host: the Words tool once a document is loaded', async () => {
    renderWebview();
    expect(screen.getByText('at the index')).toBeInTheDocument();

    act(() => useVscodeHostStore.setState({ status: 'ready', tool: 'words' }));

    expect(await screen.findByText('at the Words tool')).toBeInTheDocument();
  });

  it('follows the host: BitsMixer in its editor', async () => {
    renderWebview();
    act(() => useVscodeHostStore.setState({ status: 'ready', tool: 'bitsmixer' }));
    expect(await screen.findByText('at BitsMixer')).toBeInTheDocument();
  });

  it('follows the host: the index when the document can not be read', async () => {
    render(
      <MemoryRouter initialEntries={['/tools/words']}>
        <VscodeNavigation />
        <Routes>
          <Route path="/" element={<p>at the index</p>} />
          <Route path="/tools/words" element={<p>at the Words tool</p>} />
        </Routes>
      </MemoryRouter>
    );

    act(() =>
      useVscodeHostStore.setState({
        status: 'error',
        message: 'this version of BinEye needs a newer extension',
      })
    );

    expect(await screen.findByText('at the index')).toBeInTheDocument();
  });

  it('lets a page the user opens stay open: only a change of the host state re-routes', async () => {
    renderWebview();
    act(() => useVscodeHostStore.setState({ status: 'ready', tool: 'words' }));
    expect(await screen.findByText('at the Words tool')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'to the help' }));

    // useNavigate() returns a new function with every location change; the
    // redirect must not run again on it, or the help page bounces back
    expect(await screen.findByText('at the help')).toBeInTheDocument();

    // The document loaded again (an edit made in another editor) is the same tool's
    act(() => useVscodeHostStore.setState({ status: 'ready', tool: 'words' }));
    expect(screen.getByText('at the help')).toBeInTheDocument();
  });
});
