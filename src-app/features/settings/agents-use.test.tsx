import '@testing-library/jest-dom';
import '@i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { DesktopBindings } from '@shared/host/bindings';
import { allowAgent, keepCopiedProgram } from '@features/agents/agent-settings';
import { claudeCodeCommand, clientJson } from '@features/agents/setup-text';
import { settingsStorage } from '@utils/store/host-storage';
import { AgentsSection } from './agents-section';

const PROGRAM = 'C:\\Program Files\\Πρόγραμμα\\BinEye.exe';
const copied: string[] = [];

async function shown(setup: { program: string; args?: string[]; translocated?: boolean }) {
  const bindings: Partial<DesktopBindings> = {
    agentsReady: () => Promise.resolve({ success: true, agents: [], questions: [] }),
    agentsSetup: () =>
      Promise.resolve({ success: true, args: ['--mcp'], env: {}, translocated: false, ...setup }),
  };
  Object.assign(window, bindings);
  const view = render(<AgentsSection />);
  await act(() => Promise.resolve());
  return view;
}

describe('Settings, Agents, in an app that serves agents', () => {
  beforeAll(() =>
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: (text: string) => Promise.resolve(void copied.push(text)) },
    })
  );
  afterEach(() => Reflect.deleteProperty(window, 'agentsReady'));

  it('has none of it without the host’s part', () => {
    render(<AgentsSection />);
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByText('Set up an agent')).toBeNull();
  });

  it('keeps the switch where the server reads it, off at first', async () => {
    await shown({ program: PROGRAM });
    const toggle = screen.getByRole('switch', { name: 'Let agents use BinEye' });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(settingsStorage.getItem('bineye.agents.on')).toBe('true');
    fireEvent.click(toggle);
    expect(settingsStorage.getItem('bineye.agents.on')).toBe('false');
  });

  it('copies a setup whole, and offers it again once BinEye was moved', async () => {
    const { unmount } = await shown({ program: PROGRAM });
    fireEvent.click(screen.getByRole('button', { name: 'Copy the setup for other agents' }));
    await act(() => Promise.resolve());
    expect(JSON.parse(copied[copied.length - 1])).toEqual({
      mcpServers: { bineye: { command: PROGRAM, args: ['--mcp'] } },
    });
    expect(screen.queryByText(/was moved/)).toBeNull();
    expect(screen.getByRole('switch')).toBeChecked();
    unmount();
    const elsewhere = 'D:\\Elsewhere\\BinEye.exe';
    await shown({ program: elsewhere });
    expect(screen.getByText(/was moved/)).toBeInTheDocument();
    expect(screen.getByText(/replace the “bineye” entry/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Copy the setup for Claude Code' }));
    expect(screen.queryByText(/was moved/)).toBeNull();
    await act(() => Promise.resolve());
    // Claude Code refuses a name it has, and keeps the old path
    expect(copied[copied.length - 1].split('\n')).toEqual([
      'claude mcp remove --scope user bineye',
      // The tests' page isn't on Windows
      `claude mcp add --scope user bineye "--" '${elsewhere}' --mcp`,
    ]);
  });

  it('says how to take the place of another “bineye”, such as bineye-cli’s', async () => {
    keepCopiedProgram(PROGRAM);
    await shown({ program: PROGRAM });
    expect(screen.getByText(/claude mcp remove --scope user bineye/)).toBeInTheDocument();
  });

  it('gives no setup for a copy macOS translocated', async () => {
    await shown({ program: '/private/AppTranslocation/X/BinEye', translocated: true });
    expect(screen.getByText(/Applications/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Copy the setup/ })).toBeNull();
  });

  it('lists the agents always allowed, each with a remove button', async () => {
    allowAgent('claude-code');
    await shown({ program: PROGRAM });
    fireEvent.click(screen.getByRole('button', { name: 'Remove claude-code' }));
    expect(settingsStorage.getItem('bineye.agents.allowed')).toBe('[]');
    expect(screen.queryByText('Allowed agents')).toBeNull();
  });
});

describe('the setup’s texts', () => {
  it('quote the path for the system’s shells', () => {
    expect(claudeCodeCommand({ program: PROGRAM, args: ['--mcp'] }, true)).toBe(
      `claude mcp add --scope user bineye "--" "${PROGRAM}" --mcp`
    );
    expect(claudeCodeCommand({ program: "/home/o'neil/Bin Eye $x", args: ['--mcp'] }, false)).toBe(
      String.raw`claude mcp add --scope user bineye "--" '/home/o'\''neil/Bin Eye $x' --mcp`
    );
  });

  it('start a Flatpak by the program that starts Flatpaks', () => {
    const start = { program: 'flatpak', args: ['run', 'org.example.App', '--mcp'] };
    expect(claudeCodeCommand(start, false)).toBe(
      `claude mcp add --scope user bineye "--" 'flatpak' run org.example.App --mcp`
    );
    const env = { XDG_RUNTIME_DIR: '/run/user/1000' };
    expect(JSON.parse(clientJson({ ...start, env })).mcpServers.bineye).toEqual({
      command: 'flatpak',
      args: ['run', 'org.example.App', '--mcp'],
      env,
    });
  });

  it('are JSON a client reads back', () => {
    expect(clientJson({ program: PROGRAM, args: ['--mcp'], env: {} })).toContain(
      '"C:\\\\Program Files\\\\Πρόγραμμα\\\\BinEye.exe"'
    );
  });
});
