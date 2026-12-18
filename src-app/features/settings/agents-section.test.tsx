import '@testing-library/jest-dom';
import '@i18n';
import { fireEvent, render, screen } from '@testing-library/react';
import { settingsStorage } from '@utils/store/host-storage';
import { AGENT_FOLDERS_KEY } from './agent-folders';
import { AgentsSection } from './agents-section';
import { settingsSections } from './registry';

describe('Settings, Agents', () => {
  beforeEach(() =>
    settingsStorage.setItem(AGENT_FOLDERS_KEY, JSON.stringify([{ path: '/w', access: 'read' }]))
  );

  it('is not a section outside the desktop app: only it has the folder dialog and the server', () => {
    expect(settingsSections().map(s => s.id)).not.toContain('agents');
  });

  it('sets what agents may do in a folder, and removes it', () => {
    render(<AgentsSection />);
    fireEvent.click(screen.getByRole('button', { name: 'Read and write' }));
    expect(JSON.parse(settingsStorage.getItem(AGENT_FOLDERS_KEY) ?? '')).toEqual([
      { path: '/w', access: 'readWrite' },
    ]);
    expect(screen.getByRole('button', { name: 'Read and write' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    fireEvent.click(screen.getByRole('button', { name: /Remove/ }));
    expect(JSON.parse(settingsStorage.getItem(AGENT_FOLDERS_KEY) ?? '')).toEqual([]);
    expect(screen.queryByText('/w')).toBeNull();
  });
});
