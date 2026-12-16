/**
 * The documentation's panel without VS Code: there is one, a page asked for reaches it even before
 * its app listens, and an editor can ask for a page and for nothing else. And the manifest's part:
 * the commands, where their keys work, and the event that wakes the extension after a reload.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { DocsCommand } from '@shared/docs/vscode-panel';
import { DocsPanel, type DocsPlace, type DocsView } from './docs-panel';

const ADDRESS = '/help/en/reference/bitsmixer/ops/cipher/aes-decrypt';

class FakeView implements DocsView {
  loads: (string | undefined)[] = [];
  reveals = 0;
  posted: DocsCommand[] = [];
  load(address?: string) {
    this.loads.push(address);
  }
  reveal() {
    this.reveals++;
  }
  post(command: DocsCommand) {
    this.posted.push(command);
  }
}

function setup() {
  const views: FakeView[] = [];
  const places: DocsPlace[] = [];
  const openExample = jest.fn();
  const openSettings = jest.fn();
  const docs = new DocsPanel({
    create: () => {
      const view = new FakeView();
      views.push(view);
      return view;
    },
    setPlace: place => places.push(place),
    openExample,
    openSettings,
  });
  const shown = (back = false, forward = false) =>
    docs.receive({ type: 'bineye.docs.place', back, forward });
  return { docs, views, places, openExample, openSettings, shown };
}

describe('the panel', () => {
  it('is made once, and shown again after that', () => {
    const { docs, views } = setup();
    docs.open();
    docs.open();
    expect(views).toHaveLength(1);
    expect(views[0].loads).toEqual([undefined]);
    expect(views[0].reveals).toBe(1);
  });

  it('loads at the page it is made for, and goes to the next one asked for', () => {
    const { docs, views, shown } = setup();
    docs.open(ADDRESS);
    expect(views[0].loads).toEqual([ADDRESS]);
    shown();
    docs.open('/help/en/guides/words');
    expect(views[0].posted).toEqual([
      { type: 'bineye.docs.show', address: '/help/en/guides/words' },
    ]);
  });

  it('keeps a page asked for while its app loads', () => {
    const { docs, views, shown } = setup();
    docs.open();
    docs.open(ADDRESS);
    expect(views[0].posted).toEqual([]);
    shown();
    shown(true);
    expect(views[0].posted).toEqual([{ type: 'bineye.docs.show', address: ADDRESS }]);
  });

  it('is made again after it was closed, with nowhere to go back to', () => {
    const { docs, views, places, shown } = setup();
    docs.open();
    shown(true, true);
    expect(places.at(-1)).toEqual({ back: true, forward: true });
    docs.closed(views[0]);
    expect(places.at(-1)).toEqual({ back: false, forward: false });
    docs.go(-1);
    docs.open();
    expect(views).toHaveLength(2);
    expect(views[0].posted).toEqual([]);
  });

  it('takes the one VS Code kept over a reload, at the page that one keeps itself', () => {
    const { docs, views } = setup();
    const kept = new FakeView();
    docs.restore(kept);
    docs.open();
    expect(kept.loads).toEqual([undefined]);
    expect(kept.reveals).toBe(1);
    expect(views).toHaveLength(0);
  });

  it('goes back and forward, opens examples and the settings, and loads again', () => {
    const { docs, views, openExample, openSettings, shown } = setup();
    docs.open();
    shown(true);
    docs.go(-1);
    expect(views[0].posted).toEqual([{ type: 'bineye.docs.go', delta: -1 }]);
    docs.receive({ type: 'bineye.docs.example', tool: 'words', text: '{}' });
    expect(openExample).toHaveBeenCalledWith('words', '{}');
    docs.receive({ type: 'bineye.docs.settings' });
    expect(openSettings).toHaveBeenCalledTimes(1);
    docs.receive({ type: 'bineye.docs.reload' });
    expect(views[0].loads).toEqual([undefined, undefined]);
  });

  it('leaves what it does not know', () => {
    const { docs, openExample } = setup();
    expect(docs.receive({ type: 'ready' })).toBe(false);
    expect(docs.receive(null)).toBe(false);
    expect(docs.receive({ type: 'bineye.docs.example', tool: 'paint', text: '{}' })).toBe(false);
    expect(docs.receive({ type: 'bineye.docs.open', address: 'https://example.com' })).toBe(false);
    expect(openExample).not.toHaveBeenCalled();
  });
});

describe('an editor', () => {
  it('asks for a page, and for nothing else of the panel', () => {
    const { docs, views, openExample } = setup();
    expect(docs.receiveFromEditor({ type: 'bineye.docs.open', address: ADDRESS })).toBe(true);
    expect(views[0].loads).toEqual([ADDRESS]);
    const example = { type: 'bineye.docs.example', tool: 'words', text: '{}' };
    expect(docs.receiveFromEditor(example)).toBe(false);
    expect(openExample).not.toHaveBeenCalled();
  });
});

describe('the manifest', () => {
  interface Manifest {
    activationEvents: string[];
    contributes: {
      commands: { command: string }[];
      keybindings: { command: string; key: string; mac?: string; when: string }[];
    };
  }
  const manifest = JSON.parse(
    fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8')
  ) as Manifest;

  it('wakes the extension for a panel from before a reload', () => {
    expect(manifest.activationEvents).toEqual(['onWebviewPanel:bineye.documentation']);
  });

  it('has the commands, and their keys only in the panel and with a page to go to', () => {
    const commands = manifest.contributes.commands.map(c => c.command);
    expect(commands).toEqual(expect.arrayContaining(['bineye.openDocumentation']));
    const keys = manifest.contributes.keybindings.filter(k =>
      k.command.startsWith('bineye.documentation.')
    );
    expect(keys.map(k => [k.command, k.key, k.mac])).toEqual([
      ['bineye.documentation.back', 'alt+left', 'cmd+['],
      ['bineye.documentation.forward', 'alt+right', 'cmd+]'],
    ]);
    for (const { command, when } of keys) {
      expect(commands).toContain(command);
      expect(when).toContain("activeWebviewPanelId == 'bineye.documentation'");
      expect(when).toMatch(/&& bineye\.documentation\.canGo(Back|Forward) &&/);
      expect(when).toContain('!inputFocus');
    }
  });
});
