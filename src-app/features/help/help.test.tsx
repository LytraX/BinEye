import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import '@i18n';
import { Link, MemoryRouter, Route, Routes } from 'react-router';
import { Help } from './help';
import { releasedChanges } from './released-changes';
// A page loads as it opens, and its text or Markdown renderer with it: ready here, so that no test
// waits for them on a busy machine
import './license';
import './third-party';
import './whats-new';

// The app's own pages; the documentation's, the install notes among them, are docs-view.test.tsx's

// The route of app-routes.tsx, with a welcome screen that links like the real one does
function renderHelp(history: string[]) {
  return render(
    <MemoryRouter initialEntries={history}>
      <Routes>
        <Route
          path="/"
          element={
            <>
              <div>welcome screen</div>
              <Link to="/help/license">License</Link>
            </>
          }
        />
        <Route path="/help/*" element={<Help />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('Help', () => {
  it('shows the released versions of the changelog as what’s new', async () => {
    renderHelp(['/help/whats-new']);
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('What’s new');
    const [newest] = screen.getAllByRole('heading', { level: 2 });
    expect(newest).toHaveTextContent(/^\d+\.\d+\.\d+ [–-] \d{4}-\d{2}-\d{2}$/);
    expect(screen.getByRole('navigation', { name: 'Versions' })).toHaveTextContent('4.2.0');
  });

  it('shows the notice first, then the license as plain text', async () => {
    const { container } = renderHelp(['/help/license']);
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('BinEye');
    expect(screen.getByRole('heading', { name: 'Additional terms' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'https://github.com/LytraX/BinEye' })).toHaveAttribute(
      'href',
      'https://github.com/LytraX/BinEye'
    );
    const [text] = container.querySelectorAll('pre');
    expect(text).toHaveTextContent(
      /^GNU AFFERO GENERAL PUBLIC LICENSE Version 3, 19 November 2007/
    );
    // the notice comes before the license, and the license's indented lines are no code blocks
    const lastOfNotice = screen.getByRole('heading', { name: 'Other software' });
    expect(
      lastOfNotice.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(container.querySelectorAll('pre')).toHaveLength(1);
  });

  it('shows the third-party notices as plain text', async () => {
    const { container } = renderHelp(['/help/third-party']);
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(
      'Third-party notices'
    );
    expect(container.querySelector('pre')).toHaveTextContent(/BinEye: third-party notices/);
    expect(container.querySelector('pre')).toHaveTextContent(/@babel\/runtime [\d.]+ - MIT/);
  });

  it('cuts the changelog into its released versions and their parts', () => {
    const text = '# Changelog\n\n## Unreleased\n\n- x\n';
    expect(releasedChanges(text)).toEqual([]);
    expect(
      releasedChanges(
        `${text}\n## 1.1.0 - 2026-01-02\n\n### Added\n\n- a\n\n## 1.0.0 and earlier\n\nold\n`
      )
    ).toEqual([
      {
        id: 'v1.1.0',
        title: '1.1.0 - 2026-01-02',
        name: '1.1.0',
        text: '',
        parts: [{ id: 'v1.1.0-added', title: 'Added', text: '- a' }],
      },
      {
        id: 'v1.0.0',
        title: '1.0.0 and earlier',
        name: '1.0.0 and earlier',
        text: 'old',
        parts: [],
      },
    ]);
  });

  it('goes back to where the user came from', async () => {
    renderHelp(['/']);
    // like a welcome-screen click: an in-app navigation (PUSH)
    fireEvent.click(screen.getByRole('link', { name: 'License' }));
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('BinEye');
    fireEvent.click(screen.getByRole('button', { name: /back/i }));
    expect(screen.getByText('welcome screen')).toBeInTheDocument();
  });

  it('goes to the welcome screen when a fresh load has no history', async () => {
    // a deep link opens the page directly (POP): Back has nowhere to go, so it goes to /
    renderHelp(['/help/license']);
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('BinEye');
    fireEvent.click(screen.getByRole('button', { name: /back/i }));
    expect(screen.getByText('welcome screen')).toBeInTheDocument();
  });
});
