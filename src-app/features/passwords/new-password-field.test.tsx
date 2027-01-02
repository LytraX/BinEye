/** A password made in the dialogs that ask for a new one: what is filled, shown, copied and kept */
import '@i18n';
import fs from 'fs';
import path from 'path';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18n from 'i18next';
import { webcrypto } from 'crypto';
import { DialogSystem } from '@shared/ui/dialog-system/dialog-system';
import { useDialogStore } from '@shared/ui/dialog-system/store';
import { PASSWORD_DEFAULTS } from '@shared/utils/password/password';
import { askFields } from '@features/secrets/ask-fields';
import {
  askPasswordTwice,
  askThePassword,
  askToChangePassword,
} from '@features/secrets/password-dialogs';
import { PASSWORD_OPTIONS_KEY, usePasswordOptions } from './options-store';

const OPS = path.join(__dirname, '../../../src-shared/ops/generate/password/texts.en.json');

beforeAll(() => Object.defineProperty(window, 'crypto', { value: webcrypto, configurable: true }));
beforeEach(() => {
  localStorage.clear();
  act(() => usePasswordOptions.getState().change(PASSWORD_DEFAULTS));
  render(<DialogSystem />);
});
afterEach(() => act(() => useDialogStore.getState().closeDialog()));

const box = (label: string) => screen.getByLabelText<HTMLTextAreaElement>(label);
const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
    await Promise.resolve();
  });
const asked = (open: () => Promise<boolean>) =>
  act(async () => {
    void open();
    await Promise.resolve();
  });
const eyes = () =>
  ['Show what is typed', 'Hide what is typed'].map(
    name => screen.queryAllByRole('button', { name }).length
  );

it('fills both fields with one press, shows the password, and another press makes another', async () => {
  const run = jest.fn().mockResolvedValue(null);
  await asked(() => askPasswordTwice({ title: 'Set', label: 'Password', confirm: 'Keep', run }));
  expect(screen.queryByText('117 bits')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Copy the password' })).toBeNull();
  expect(eyes()).toEqual([2, 0]);
  await press('Generate');
  await screen.findByText('117 bits');
  const first = box('Password').value;
  expect(first).toHaveLength(20);
  expect(box('The same again').value).toBe(first);
  expect(eyes()).toEqual([1, 1]);
  expect(screen.getByText('If you forget it, the secrets can’t be recovered.')).toBeVisible();
  await press('Generate');
  await waitFor(() => expect(box('Password').value).not.toBe(first));
  const made = box('Password').value;
  await press('Keep');
  expect(run).toHaveBeenCalledWith(made, expect.any(AbortSignal));
});

it('copies what it made, and no longer says a strength once the text is typed over', async () => {
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  await asked(() =>
    askPasswordTwice({ title: 'Set', label: 'Password', confirm: 'Keep', run: jest.fn() })
  );
  await press('Generate');
  await screen.findByText('117 bits');
  await press('Copy the password');
  expect(writeText).toHaveBeenCalledWith(box('Password').value);
  fireEvent.change(box('Password'), { target: { value: 'typed' } });
  expect(screen.queryByText('117 bits')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Copy the password' })).toBeNull();
});

it('an option changes the password that was made, never one that was typed', async () => {
  await asked(() =>
    askPasswordTwice({ title: 'Set', label: 'Password', confirm: 'Keep', run: jest.fn() })
  );
  fireEvent.change(box('Password'), { target: { value: 'typed' } });
  await press('Password options');
  const words = () => screen.getByRole('radio', { name: 'Words' });
  await act(async () => {
    fireEvent.click(words());
    await Promise.resolve();
  });
  expect(box('Password').value).toBe('typed');
  await press('Generate');
  await waitFor(() => expect(box('Password').value).toMatch(/^[a-z]+(-[a-z]+){6}$/));
  fireEvent.click(screen.getByRole('switch', { name: 'Capitals' }));
  await waitFor(() => expect(box('Password').value).toMatch(/^[A-Z][a-z]+(-[A-Z][a-z]+){6}$/));
  expect(box('The same again').value).toBe(box('Password').value);
  // The options stay on this computer, and nothing of a password with them
  await waitFor(() =>
    expect(JSON.parse(localStorage.getItem(PASSWORD_OPTIONS_KEY) ?? 'null')).toEqual({
      version: 1,
      options: { ...PASSWORD_DEFAULTS, of: 'words', capitals: true },
    })
  );
});

it('opens the options, with the reason, when they give no password', async () => {
  act(() => usePasswordOptions.getState().change({ length: 2 }));
  await asked(() =>
    askPasswordTwice({ title: 'Set', label: 'Password', confirm: 'Keep', run: jest.fn() })
  );
  await press('Generate');
  expect(screen.getByRole('alert')).toHaveTextContent(
    '2 characters can’t have one of each. Use 4 or more'
  );
  expect(box('Password').value).toBe('');
});

it('is where a new password is asked for, and not for the one there is', async () => {
  const buttons = () => screen.queryAllByRole('button', { name: 'Generate' });
  await asked(() => askToChangePassword({ title: 'Change', run: jest.fn() }));
  expect(buttons()).toHaveLength(1);
  await press('Generate');
  await screen.findByText('117 bits');
  expect(box('Current password').value).toBe('');
  expect(box('New password again').value).toBe(box('New password').value);
  await press('Cancel');
  await asked(() =>
    askThePassword({ title: 'Unlock', label: 'Password', confirm: 'Unlock', run: jest.fn() })
  );
  expect(buttons()).toHaveLength(0);
});

it('starts with one where the dialog was opened for it', async () => {
  await asked(() =>
    askFields({
      title: 'Generate API_KEY',
      fields: [{ name: 'value', label: 'The value', generates: { atStart: true } }],
      confirm: 'Use it',
      run: () => Promise.resolve(null),
    })
  );
  await waitFor(() => expect(box('The value').value).toHaveLength(20));
});

it('has the node’s words for what both have', () => {
  const op = JSON.parse(fs.readFileSync(OPS, 'utf8')) as {
    params: Record<string, { label: string; values?: Record<string, string> }>;
    errors: Record<string, string>;
  };
  const texts = i18n.getResource('en', 'translation', 'ui.passwords') as {
    of: Record<string, string>;
    options: Record<string, string>;
    sets: Record<string, string>;
    problems: Record<string, string>;
  };
  for (const [name, label] of Object.entries(texts.options))
    expect([name, op.params[name]?.label]).toEqual([name, label]);
  expect(texts.of).toEqual(op.params.of?.values);
  expect(texts.sets).toEqual(op.params.symbolSet?.values);
  const plain = (text: string) =>
    text.replace(/[’']/g, "'").replace(/[“”]/g, '').replace(/\.$/, '');
  for (const [key, text] of Object.entries(texts.problems))
    expect([key, plain(op.errors[key] ?? '')]).toEqual([key, plain(text)]);
});
