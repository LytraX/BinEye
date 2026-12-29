/**
 * The settings screen (settings.tsx, registry.ts): the sections the tools register, a URL per
 * section, the section list switching sections in place, and Close and Escape going back to the
 * page the screen was opened from, or to `/` when it was opened directly.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { i18n } from '@i18n';
import '@features/tools/settings-sections';
import { Settings } from './settings';
import {
  GENERAL_SECTION,
  registerSettingsSection,
  settingsPath,
  settingsSections,
  useOpenSettings,
} from './registry';

jest.mock('@assets/wordsicon.svg?react', () => () => null, { virtual: true });
jest.mock('@assets/bitsmixericon.svg?react', () => () => null, { virtual: true });

void i18n;

/** Where the router is: shown by every page, read by the tests */
function Where() {
  const { pathname, state } = useLocation();
  return <output data-testid="where">{`${pathname} ${JSON.stringify(state)}`}</output>;
}

function Tool() {
  const open = useOpenSettings();
  return (
    <>
      <p>the tool</p>
      <button onClick={() => open('bitsmixer')}>open settings</button>
    </>
  );
}

function renderAt(entries: (string | { pathname: string; state?: unknown })[], index?: number) {
  return render(
    <MemoryRouter initialEntries={entries} initialIndex={index}>
      <Routes>
        <Route path="/" element={<p>the start</p>} />
        <Route path="/tools/bitsmixer" element={<Tool />} />
        <Route path="/settings/:section?" element={<Settings />} />
      </Routes>
      <Where />
    </MemoryRouter>
  );
}

const where = () => screen.getByTestId('where').textContent;

describe('settings sections', () => {
  it('lists General, then the tools that registered theirs', () => {
    expect(settingsSections().map(s => [s.group, s.id])).toEqual([
      ['app', GENERAL_SECTION],
      ['tools', 'words'],
      ['tools', 'bitsmixer'],
    ]);
  });

  it("gives each section its URL, General's the screen's own", () => {
    expect(settingsPath()).toBe('/settings');
    expect(settingsPath(GENERAL_SECTION)).toBe('/settings');
    expect(settingsPath('bitsmixer')).toBe('/settings/bitsmixer');
  });

  it('replaces a section registered again under the same id, and keeps the order', () => {
    const words = settingsSections().find(s => s.id === 'words');
    if (!words) throw new Error('no Words section');
    registerSettingsSection({ ...words });
    expect(settingsSections().map(s => s.id)).toEqual([GENERAL_SECTION, 'words', 'bitsmixer']);
  });
});

describe('settings screen', () => {
  it('shows the section of its URL, selected in the list', async () => {
    renderAt(['/settings/words']);
    expect(await screen.findByText('PNG export scale')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Words' })).toHaveAttribute('aria-selected', 'true');
  });

  it('shows General at /settings, and General for a section that is not there', async () => {
    renderAt(['/settings/nothing-here']);
    expect(await screen.findByRole('tab', { name: 'General' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(where()).toMatch(/^\/settings /);
  });

  it('says on the web that the browser updates BinEye, with nothing to set or check', async () => {
    renderAt(['/settings']);
    expect(await screen.findByText('In the browser, BinEye updates itself.')).toBeInTheDocument();
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByRole('button', { name: 'Check now' })).toBeNull();
  });

  it('switches sections in place, keeping where it was opened from', async () => {
    renderAt(
      ['/tools/bitsmixer', { pathname: '/settings', state: { from: '/tools/bitsmixer' } }],
      1
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'BitsMixer' }));
    expect(await screen.findByText('Embed added files up to')).toBeInTheDocument();
    expect(where()).toBe('/settings/bitsmixer {"from":"/tools/bitsmixer"}');
    // Close: back to the tool, one entry back (the section change replaced its entry)
    fireEvent.click(screen.getByRole('button', { name: 'Close the settings' }));
    expect(await screen.findByText('the tool')).toBeInTheDocument();
    expect(where()).toBe('/tools/bitsmixer null');
  });

  it('opens on a section from a page, and Escape goes back to that page', async () => {
    renderAt(['/tools/bitsmixer']);
    fireEvent.click(screen.getByRole('button', { name: 'open settings' }));
    expect(await screen.findByText('Embed added files up to')).toBeInTheDocument();
    expect(where()).toBe('/settings/bitsmixer {"from":"/tools/bitsmixer"}');
    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(await screen.findByText('the tool')).toBeInTheDocument();
  });

  it('goes to the start when it was opened directly', async () => {
    renderAt(['/settings/words']);
    await screen.findByText('PNG export scale');
    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(await screen.findByText('the start')).toBeInTheDocument();
    expect(where()).toBe('/ null');
  });

  it('leaves Escape to an open menu', async () => {
    renderAt(
      [
        '/tools/bitsmixer',
        { pathname: '/settings/bitsmixer', state: { from: '/tools/bitsmixer' } },
      ],
      1
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Embed added files up to: 16 MiB' }));
    expect(await screen.findByRole('menu')).toBeInTheDocument();
    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(where()).toBe('/settings/bitsmixer {"from":"/tools/bitsmixer"}');
  });

  it('shows the chosen section bold in the list', async () => {
    renderAt(['/settings/words']);
    await screen.findByText('PNG export scale');
    const weight = (name: string) => getComputedStyle(screen.getByRole('tab', { name })).fontWeight;
    expect(weight('Words')).toMatch(/^var\(--joy-fontWeight-lg\b/);
    expect(weight('BitsMixer')).not.toBe(weight('Words'));
  });

  it.each(['words', 'bitsmixer'])('draws every switch of %s with the one switch', async id => {
    renderAt([`/settings/${id}`]);
    await screen.findByRole('heading', { level: 2 });
    const switches = screen.getAllByRole('switch');
    expect(switches.length).toBeGreaterThan(0);
    for (const sw of switches) expect(sw.closest('[data-setting-switch]')).not.toBeNull();
  });
});
