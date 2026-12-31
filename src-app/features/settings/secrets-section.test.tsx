import '@i18n';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { DialogSystem } from '@shared/ui/dialog-system/dialog-system';
import { useDialogStore } from '@shared/ui/dialog-system/store';
import {
  deviceSecretsDisk,
  fakeDeviceSecrets,
  type DeviceSecretsDisk,
} from '@shared/tools/bitsmixer/device-secrets-test-utils';
import { settingsSections } from './registry';
import './register-secrets';
import { SecretsSection } from './secrets-section';

const mockSnack = jest.fn();
jest.mock('@shared/ui/snack', () => ({ showSnack: (...a: unknown[]) => mockSnack(...a) }));

const VALUE = 'blue-kettle-42';
let disk: DeviceSecretsDisk;
let host: ReturnType<typeof fakeDeviceSecrets>;

const kept = async (name: string) => {
  await host.bmDeviceSecrets({ op: 'keep', name, value: VALUE });
};
const show = async () => {
  render(
    <>
      <SecretsSection />
      <DialogSystem />
    </>
  );
  await screen.findByText('Kept on this device');
};
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const dialog = () => within(screen.getByRole('dialog'));
const type = (label: string, text: string) =>
  fireEvent.change(dialog().getByLabelText(label), { target: { value: text } });
const confirm = (name: string) => fireEvent.click(dialog().getByRole('button', { name }));
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
const choose = (name: string, item: string) => {
  press(`Options of ${name}`);
  fireEvent.click(screen.getByRole('menuitem', { name: item }));
};

beforeEach(() => {
  act(() => useDialogStore.getState().closeDialog());
  mockSnack.mockReset();
  disk = deviceSecretsDisk();
  host = fakeDeviceSecrets(disk, () => Date.UTC(2026, 11, 31, 12));
  Object.assign(globalThis, { bmDeviceSecrets: host.bmDeviceSecrets.bind(host) });
});

it('is no section where the host keeps no secrets', () => {
  expect(settingsSections().map(({ id }) => id)).not.toContain('secrets');
});

it('says in one line that there is none, and adds one without showing its value', async () => {
  await show();
  expect(screen.getByText('No secrets are kept yet.')).toBeInTheDocument();
  press('Add…');
  await screen.findByRole('dialog');
  expect(dialog().getByRole('button', { name: 'Add' })).toBeDisabled();
  type('Name', 'API KEY');
  type('Value', VALUE);
  confirm('Add');
  expect(await dialog().findByRole('alert')).toHaveTextContent('Use letters, digits and _');
  type('Name', 'API_KEY');
  confirm('Add');
  await closed();
  expect(screen.getByText('API_KEY')).toBeInTheDocument();
  expect(screen.getByText(/^changed on .*2026/)).toBeInTheDocument();
  expect(document.body.innerHTML).not.toContain(VALUE);
  press('Add…');
  await screen.findByRole('dialog');
  type('Name', 'API_KEY');
  type('Value', 'other');
  confirm('Add');
  expect(await dialog().findByRole('alert')).toHaveTextContent('API_KEY is in the list already.');
  expect(disk.file?.kept.map(({ value }) => value)).toEqual([VALUE]);
});

it('changes a value, and deletes one after a question', async () => {
  await kept('API_KEY');
  await show();
  choose('API_KEY', 'Change the value…');
  await screen.findByRole('dialog');
  type('Value', 'red');
  fireEvent.keyDown(dialog().getByLabelText('Value'), { key: 'Enter' });
  await closed();
  expect(disk.file?.kept.map(({ value }) => value)).toEqual(['red']);
  choose('API_KEY', 'Delete…');
  expect(await screen.findByText('Documents that use it will have no value for it.')).toBeVisible();
  confirm('Cancel');
  await closed();
  expect(disk.file?.kept).toHaveLength(1);
  choose('API_KEY', 'Delete…');
  await screen.findByRole('dialog');
  confirm('Delete');
  expect(await screen.findByText('No secrets are kept yet.')).toBeInTheDocument();
});

it('sets a master password typed twice, locks, and opens again only with it', async () => {
  await kept('API_KEY');
  await show();
  expect(screen.getByRole('radio', { name: /This computer/ })).toBeChecked();
  fireEvent.click(screen.getByRole('radio', { name: /Master password/ }));
  await screen.findByRole('dialog');
  expect(dialog().getByText('If you forget it, the secrets can’t be recovered.')).toBeVisible();
  type('Master password', 'pw');
  type('The same again', 'other');
  confirm('Set');
  expect(await dialog().findByRole('alert')).toHaveTextContent('aren’t the same');
  expect(disk.file?.by).toBe('system');
  type('The same again', 'pw');
  confirm('Set');
  await closed();
  expect(disk.file?.by).toBe('password');
  press('Lock now');
  fireEvent.click(await screen.findByRole('button', { name: 'Unlock…' }));
  await screen.findByRole('dialog');
  type('Master password', 'no');
  confirm('Unlock');
  expect(await dialog().findByRole('alert')).toHaveTextContent('This isn’t the master password.');
  type('Master password', 'pw');
  confirm('Unlock');
  await closed();
  expect(await screen.findByRole('button', { name: 'Lock now' })).toBeInTheDocument();
});

const PASSWORD = { op: 'protect', by: 'password', password: 'pw' } as const;
const wrong = async () =>
  expect(await dialog().findByRole('alert')).toHaveTextContent('This isn’t the master password.');

for (const state of ['open', 'locked'])
  it(`${state}, another password needs the current one`, async () => {
    await kept('API_KEY');
    await host.bmDeviceSecrets(PASSWORD);
    if (state === 'locked') await host.bmDeviceSecrets({ op: 'lock' });
    await show();
    press('Change the password…');
    await screen.findByRole('dialog');
    type('Current password', 'no');
    type('New password', 'new');
    type('New password again', 'new');
    confirm('Change');
    await wrong();
    expect(dialog().getByLabelText('Current password')).toBeInvalid();
    expect(dialog().getByLabelText('New password')).toHaveValue('new');
    expect(dialog().getByLabelText('New password again')).toHaveValue('new');
    expect(disk.file?.password).toBe('pw');
    type('Current password', 'pw');
    confirm('Change');
    await closed();
    expect(disk.file?.password).toBe('new');
  });

for (const state of ['open', 'locked'])
  it(`${state}, back to this computer needs the password, and nothing changes without it`, async () => {
    await kept('API_KEY');
    await host.bmDeviceSecrets(PASSWORD);
    if (state === 'locked') await host.bmDeviceSecrets({ op: 'lock' });
    await show();
    fireEvent.click(screen.getByRole('radio', { name: /This computer/ }));
    expect(await screen.findByText(/^BinEye won’t ask for it any more/)).toBeVisible();
    confirm('Cancel');
    await closed();
    expect(screen.getByRole('radio', { name: /Master password/ })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: /This computer/ }));
    await screen.findByRole('dialog');
    type('Current password', 'no');
    confirm('Stop using it');
    await wrong();
    expect(disk.file?.by).toBe('password');
    type('Current password', 'pw');
    confirm('Stop using it');
    await closed();
    expect(disk.file?.by).toBe('system');
    expect(screen.getByRole('radio', { name: /This computer/ })).toBeChecked();
    expect(disk.file?.kept.map(({ value }) => value)).toEqual([VALUE]);
  });

it('without a keyring *This computer* is off with the reason', async () => {
  disk.system = { available: false, why: 'noService' };
  await show();
  expect(screen.getByRole('radio', { name: /This computer/ })).toBeDisabled();
  expect(screen.getByText('This desktop has no keyring to keep the key in.')).toBeInTheDocument();
});

it('with a lost key it says so, tries again, and starts an empty list after a question', async () => {
  await kept('API_KEY');
  disk.trouble = 'keyLost';
  await show();
  expect(screen.getByText(/^These secrets can’t be opened any more/)).toBeInTheDocument();
  expect(screen.getByText('API_KEY')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Options/ })).toBeNull();
  press('Try again');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled());
  press('Start an empty list…');
  expect(await screen.findByText(/BinEye keeps their file/)).toBeVisible();
  confirm('Start an empty list');
  expect(await screen.findByText('No secrets are kept yet.')).toBeInTheDocument();
  expect(disk.aside).toHaveLength(1);
});

it('offers no empty list for a file of a newer BinEye', async () => {
  disk.trouble = 'newer';
  await show();
  expect(screen.getByText(/A newer version of BinEye/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Start an empty list…' })).toBeNull();
});
