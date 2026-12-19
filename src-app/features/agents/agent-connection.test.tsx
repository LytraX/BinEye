import '@testing-library/jest-dom';
import { i18n } from '@i18n';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AgentsEvent, DesktopBindings } from '@shared/host/bindings';
import type { AppRequest } from '@shared/mcp/app/messages';
import { DialogSystem } from '@shared/ui/dialog-system';
import { ask } from '@shared/ui/dialog-system/ask';
import { useDialogStore } from '@shared/ui/dialog-system/store';
import { useStartStore } from '@ui/start-loader/start-status';
import { startAgentConnection } from './agent-connection';
import { AgentNotice } from './agent-notice';
import { allowAgent, isAgentAllowed, removeAllowedAgent } from './agent-settings';
import { openFiles, provideOpenDocument, showsTool, type DocumentNow } from './open-documents';

// The start is drawn already, and nothing but a dialog is in the way
jest.mock('@features/start-questions/nothing-asks', () => ({
  untilNothingAsks: async (over: () => boolean) => {
    const { useDialogStore: store } = jest.requireActual<
      typeof import('@shared/ui/dialog-system/store')
    >('@shared/ui/dialog-system/store');
    while (!over() && store.getState().open) await new Promise(go => setTimeout(go, 5));
  },
}));

const answers = new Map<number, unknown>();
const files: string[][] = [];
const stopped: string[] = [];

const tell = (event: AgentsEvent) => act(() => window.bineye?.agents?.(event));
const question = (id: number, session: string, request: AppRequest, name = `Agent ${session}`) =>
  tell({ type: 'question', question: { id, session, name, request } });
const permit = (id: number, session: string) => question(id, session, { type: 'permit' });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const asksFor = (name: string) => screen.findByText(`Let ${name} use BinEye?`);

let words: DocumentNow | null = null;
let changed: () => void = () => undefined;

beforeAll(async () => {
  const bindings: Partial<DesktopBindings> = {
    agentsReady: () => Promise.resolve({ success: true, agents: [], questions: [] }),
    agentsAnswer: (id, text) => {
      answers.set(id, JSON.parse(text));
      return Promise.resolve({ success: true });
    },
    agentsFiles: paths => {
      files.push(paths);
      return Promise.resolve({ success: true });
    },
    agentsStop: session => {
      stopped.push(session);
      return Promise.resolve({ success: true });
    },
  };
  Object.assign(window, bindings, { bineye: {} });
  provideOpenDocument('words', { read: () => words, subscribe: fn => (changed = fn) });
  startAgentConnection();
  await act(() => Promise.resolve());
});

beforeEach(() => {
  answers.clear();
  render(
    <>
      <DialogSystem />
      <AgentNotice />
    </>
  );
});

describe('the question', () => {
  it('asks once for a session, and answers every time it was asked', async () => {
    permit(1, 'a');
    await asksFor('Agent a');
    // Its server gave up waiting, and asks again: one dialog
    permit(2, 'a');
    press('Allow once');
    await waitFor(() =>
      expect([...answers]).toEqual([
        [1, { answer: 'once' }],
        [2, { answer: 'once' }],
      ])
    );
    // The answer came after its server had given up: it counts for the next call
    permit(3, 'a');
    expect(answers.get(3)).toEqual({ answer: 'once' });
    expect(useDialogStore.getState().open).toBe(false);
  });

  it('asks for two agents one after the other', async () => {
    permit(1, 'b');
    permit(2, 'c');
    await asksFor('Agent b');
    expect(screen.queryByText(/Agent c/)).toBeNull();
    press('Don’t allow');
    await asksFor('Agent c');
    press('Allow once');
    await waitFor(() => expect(answers.get(2)).toEqual({ answer: 'once' }));
    expect(answers.get(1)).toEqual({ answer: 'no' });
  });

  it('keeps the name of an agent that is always allowed, until the user takes it off', async () => {
    permit(1, 'd');
    await asksFor('Agent d');
    press('Always allow');
    await waitFor(() => expect(answers.get(1)).toEqual({ answer: 'always' }));
    expect(isAgentAllowed('Agent d')).toBe(true);
    removeAllowedAgent('Agent d');
    permit(2, 'd');
    await asksFor('Agent d');
    press('Don’t allow');
    await waitFor(() => expect(answers.get(2)).toEqual({ answer: 'no' }));
  });

  it('goes away with the agent’s server, unanswered', async () => {
    permit(1, 'e');
    await asksFor('Agent e');
    tell({ type: 'gone', id: 1 });
    await waitFor(() => expect(useDialogStore.getState().open).toBe(false));
    expect(answers.size).toBe(0);
  });

  it('closed without an answer is put off, and asked anew by the next call', async () => {
    permit(1, 'f');
    await asksFor('Agent f');
    act(() => useDialogStore.getState().closeDialog());
    await waitFor(() => expect(answers.get(1)).toEqual({ answer: 'later' }));
    permit(2, 'f');
    await asksFor('Agent f');
    press('Allow once');
    await waitFor(() => expect(answers.get(2)).toEqual({ answer: 'once' }));
  });

  it('waits for a dialog that took its place, and for one that was there first', async () => {
    permit(1, 'g');
    await asksFor('Agent g');
    let other!: Promise<unknown>;
    act(() => {
      other = ask({ title: 'Save?', content: '', buttons: [{ label: 'Save it', value: 1 }] });
    });
    await screen.findByText('Save?');
    press('Save it');
    expect(await other).toBe(1);
    await asksFor('Agent g');
    press('Allow once');
    await waitFor(() => expect(answers.get(1)).toEqual({ answer: 'once' }));
  });

  it('reads right for an agent that gives no name', async () => {
    expect(i18n.t('ui.agents.unnamed')).toBe(i18n.t('mcp.app.agent'));
    question(1, 'n', { type: 'permit' }, i18n.t('mcp.app.agent'));
    await screen.findByText('Let an agent use BinEye?');
    press('Don’t allow');
    await waitFor(() => expect(answers.size).toBe(1));
  });

  it('shows a name as plain text', async () => {
    question(1, 'h', { type: 'permit' }, '<b>{{x}}</b>$t(ui.agents.stop)');
    await asksFor('<b>{{x}}</b>$t(ui.agents.stop)');
    press('Don’t allow');
    await waitFor(() => expect(answers.size).toBe(1));
  });
});

describe('the documents open in the window', () => {
  const its: DocumentNow = {
    load: 1,
    name: 'a.bineye',
    path: 'D:\\a.bineye',
    sheets: [{ id: 's', name: 'S' }],
    shown: 's',
    unsaved: false,
  };
  const listed = () => {
    question(9, 'list', { type: 'list' });
    return (answers.get(9) as { documents: { id: string; onScreen: boolean }[] }).documents;
  };

  it('have an id until another document takes their place', () => {
    expect(listed()).toEqual([]);
    words = its;
    const [{ id, ...rest }] = listed();
    expect(rest).toEqual({
      ...{ tool: 'words', onScreen: false, name: 'a.bineye', shown: 's', unsaved: false },
      sheets: [{ id: 's', name: 'S' }],
    });
    // A save as: the same document
    words = { ...its, name: 'b.bineye', path: 'D:\\b.bineye' };
    expect(listed()[0].id).toBe(id);
    // The same file opened again: another
    words = { ...its, load: 2 };
    expect(listed()[0].id).not.toBe(id);
  });

  it('are on screen while the window shows their tool', () => {
    words = its;
    showsTool('words');
    expect(listed()[0].onScreen).toBe(true);
    showsTool('bitsmixer');
    expect(listed()[0].onScreen).toBe(false);
  });

  it('say it while the tool of the start isn’t loaded, or has its document on the way', () => {
    const list = () => {
      question(9, 'list', { type: 'list' });
      return answers.get(9) as { opening?: boolean };
    };
    useStartStore.getState().setTool('bitsmixer');
    expect(list().opening).toBe(true);
    let opening = true;
    provideOpenDocument('bitsmixer', {
      read: () => null,
      opening: () => opening,
      subscribe: () => undefined,
    });
    expect(list().opening).toBe(true);
    opening = false;
    expect(list().opening).toBeUndefined();
  });

  it('tell the host their files whenever they change', async () => {
    words = its;
    changed();
    changed();
    await act(() => Promise.resolve());
    expect(files[files.length - 1]).toEqual(['D:\\a.bineye']);
    words = { ...its, path: null };
    expect(openFiles()).toEqual([]);
  });
});

describe('the sidebar’s notice', () => {
  it('has each agent on its own line with Stop, and goes with the last', () => {
    expect(screen.queryByRole('button', { name: /connected/ })).toBeNull();
    tell({
      type: 'agents',
      agents: [
        { session: 's1', name: 'One' },
        { session: 's2', name: 'Two' },
      ],
    });
    press('2 agents are connected');
    press('Stop Two');
    expect(stopped).toEqual(['s2']);
    tell({ type: 'agents', agents: [{ session: 's1', name: 'One' }] });
    expect(screen.queryByText('Two')).toBeNull();
    tell({ type: 'agents', agents: [] });
    expect(screen.queryByText('One')).toBeNull();
  });
});

it('lists an allowed agent once', () => {
  allowAgent('X');
  allowAgent('X');
  removeAllowedAgent('X');
  expect(isAgentAllowed('X')).toBe(false);
});
