/**
 * The question of the update check (start-questions.tsx): asked while there's no answer, over
 * nothing else, and what each way out of it stores.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { i18n } from '@i18n';
import { DialogSystem } from '@shared/ui/dialog-system';
import { ask } from '@shared/ui/dialog-system/ask';
import { useDialogStore } from '@shared/ui/dialog-system/store';
import { useStartStore } from '@ui/start-loader/start-status';
import { updates as realUpdates } from '@features/updates';
import type { UpdateChecker } from '@features/updates/update-checker';
import { StartQuestions } from './start-questions';

jest.mock('@features/updates', () => {
  const { SharedFile } = jest.requireActual<typeof import('@features/updates/update-test-utils')>(
    '@features/updates/update-test-utils'
  );
  return { updates: new SharedFile().open(() => Promise.resolve({ success: true })) };
});

void i18n;
const updates = realUpdates as UpdateChecker;
const TITLE = 'Check for updates automatically?';
const choice = () => updates.choice.getState().updates.check;
const pass = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));
const drawn = () =>
  act(() => useStartStore.setState({ tool: 'words', marks: new Set(['tool-painted']) }));

beforeEach(() => {
  jest.useFakeTimers();
  updates.choose('ask');
  useStartStore.setState({ tool: 'words', marks: new Set(), failure: null });
});
afterEach(() => {
  act(() => useDialogStore.getState().closeDialog());
  jest.useRealTimers();
});

const open = () =>
  render(
    <>
      <DialogSystem />
      <StartQuestions />
    </>
  );

it('waits for the start, offers two equal answers, and keeps the one given', async () => {
  open();
  await pass(5000);
  expect(screen.queryByText(TITLE)).toBeNull();
  drawn();
  await pass(2000);
  expect(screen.getByText(TITLE)).toBeInTheDocument();
  const [no, yes] = ['No', 'Yes, check'].map(name => screen.getByRole('button', { name }));
  expect(no.className).toBe(yes.className);
  expect(no).not.toHaveFocus();
  expect(yes).not.toHaveFocus();
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  expect(screen.getByText('Privacy policy')).toBeInTheDocument();
  fireEvent.click(yes);
  await pass(2000);
  expect(choice()).toBe('yes');
  expect(screen.queryByText(TITLE)).toBeNull();
});

it('takes Escape as no answer, asked again only at the next start', async () => {
  const { unmount } = open();
  drawn();
  await pass(2000);
  fireEvent.keyDown(screen.getByText(TITLE), { key: 'Escape' });
  await pass(5000);
  expect(screen.queryByText(TITLE)).toBeNull();
  expect(choice()).toBe('ask');
  unmount();
  open();
  await pass(2000);
  expect(screen.getByText(TITLE)).toBeInTheDocument();
});

it('waits behind another dialog, and comes back when one takes its place', async () => {
  const other = () =>
    act(() => {
      void ask({ title: 'Unsaved', content: '', buttons: [{ label: 'OK', value: 1 }] });
    });
  open();
  other();
  drawn();
  await pass(5000);
  expect(screen.queryByText(TITLE)).toBeNull();
  act(() => useDialogStore.getState().closeDialog());
  await pass(2000);
  expect(screen.getByText(TITLE)).toBeInTheDocument();
  other();
  await pass(5000);
  expect(screen.getByText('Unsaved')).toBeInTheDocument();
  act(() => useDialogStore.getState().closeDialog());
  await pass(2000);
  expect(screen.getByText(TITLE)).toBeInTheDocument();
});

it('closes when it is answered elsewhere', async () => {
  open();
  drawn();
  await pass(2000);
  act(() => updates.choose('no'));
  await pass(1000);
  expect(screen.queryByText(TITLE)).toBeNull();
  expect(choice()).toBe('no');
});
