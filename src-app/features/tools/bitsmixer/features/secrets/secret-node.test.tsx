/** The Secret node: what is typed stays in its field until it's confirmed, and is never drawn after */
import '@i18n';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { webcrypto } from 'crypto';
import type { ReactNode } from 'react';
import type { SecretForm } from '@shared/tools/bitsmixer/projection/secret';
import type { SecretNode as SecretNodeModel } from '@shared/tools/bitsmixer/projection/sheet';
import type { BmNodeProps } from '@/bitsmixer/features/nodes/bm-node-frame';
import type { NodeMenuItem } from '@/bitsmixer/features/nodes/node-menu';
import {
  clearSecrets,
  forgetSecret,
  secretOf,
  openDocumentSecrets,
  setSecret,
  takeDeviceSecrets,
  takeDocumentSecrets,
  takeSecretsFile,
  type DeviceSecrets,
  type SecretsFile,
} from '@/bitsmixer/stores/secrets';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { SecretNode } from './secret-node';

let mockMenu: readonly NodeMenuItem[] | undefined;
jest.mock('@/bitsmixer/features/nodes/bm-node-frame', () => ({
  BmNodeFrame: (props: { children: ReactNode; menuItems?: readonly NodeMenuItem[] }) => {
    mockMenu = props.menuItems;
    return props.children;
  },
}));
jest.mock('@/bitsmixer/features/nodes/result-strip', () => ({ ResultStrip: () => null }));
const mockAsk = jest.fn();
jest.mock('@shared/ui/dialog-system/ask', () => ({ ask: (...a: unknown[]) => mockAsk(...a) }));

const mockKeep = jest.fn();
const mockAllow = jest.fn();
let mockHasDevice = false;
jest.mock('./device', () => ({
  useCanKeepOnDevice: () => mockHasDevice,
  keepTyped: (...a: unknown[]) => Promise.resolve(mockKeep(...a)),
  allowOnDocument: (...a: unknown[]) => Promise.resolve(mockAllow(...a)),
  leaveOnDocument: jest.fn(),
}));

const mockPermit = jest.fn();
jest.mock('./secrets-file', () => ({
  chooseSecretsFile: jest.fn(),
  leaveSecretsFile: jest.fn(),
  permitSecretsFile: () => Promise.resolve(mockPermit()),
}));
let mockHost = 'vscode';
jest.mock('@/bitsmixer/features/document/document', () => ({
  documents: {
    get host() {
      return mockHost;
    },
  },
}));

const mockInDocument = jest.fn();
jest.mock('./in-document', () => ({
  keepInDocument: (name: string) => mockInDocument('keep', name),
  takeOut: (name: string) => mockInDocument('take', name),
  unlockDocument: () => mockInDocument('unlock'),
  changeDocumentPassword: () => mockInDocument('password'),
  onDocumentSecrets: () => undefined,
}));

const VALUE = 'zq#7Vk';
const TAKE = 'Take it from a .env file…';
const CHANGE = 'Change the .env file…';

const secret = (form: SecretForm, name = 'API_KEY'): SecretNodeModel => ({
  id: name,
  kind: 'secret',
  x: 0,
  y: 0,
  name,
  form,
});
const nodeOf = (form: SecretForm, name?: string) => (
  <SecretNode {...({ node: secret(form, name) } as BmNodeProps<SecretNodeModel>)} />
);
const show = (form: SecretForm = 'text') => render(nodeOf(form));
const editor = () => screen.getByRole('textbox', { name: 'The value of API_KEY' });
const type = (text: string) => {
  if (!screen.queryByRole('textbox'))
    fireEvent.click(screen.getByLabelText('The value of API_KEY'));
  fireEvent.change(editor(), { target: { value: text } });
};
const press = (key: string) => fireEvent.keyDown(editor(), { key });
const choose = (label: string) =>
  act(() => mockMenu?.find(item => item.label === label)?.onAction());

beforeAll(() => Object.defineProperty(window, 'crypto', { value: webcrypto, configurable: true }));
beforeEach(() => {
  clearSecrets();
  const sheet = {
    id: 'sheet-1',
    displayName: '',
    nodes: [secret('text'), secret('text', 'OTHER')],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    hideSpeedNotes: false,
    frames: [],
  };
  useSheetsStore.getState().loadAll([sheet], sheet.id);
  mockAsk.mockReset();
});

it('takes the value on Enter, and then shows a row of dots of one length', () => {
  const { container } = show();
  expect(mockMenu?.map(({ label }) => label)).toEqual([TAKE]);
  type(VALUE);
  expect(secretOf('API_KEY')).toBeUndefined();
  press('Enter');
  expect(secretOf('API_KEY')).toBe(VALUE);
  const row = screen.getByRole('img', { name: 'API_KEY has a value' }).textContent;
  act(() => setSecret('API_KEY', VALUE.repeat(20)));
  expect(screen.getByRole('img').textContent).toBe(row);
  expect(container.innerHTML).not.toContain(VALUE);
});

it('gives a copy only of what the eye shows', () => {
  show();
  type(VALUE);
  expect(fireEvent.copy(editor())).toBe(false);
  expect(fireEvent.cut(editor())).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Show the value' }));
  expect(fireEvent.copy(editor())).toBe(true);
  // Typed again another time, it starts covered
  press('Escape');
  type(VALUE);
  expect(screen.getByRole('button', { name: 'Show the value' })).toBeInTheDocument();
});

it.each([
  ['hex', /isn’t hex/],
  ['base64', /isn’t Base64/],
] as const)('text that isn’t %s is said without the text, and not taken', (form, words) => {
  const { container } = show(form);
  type(VALUE);
  press('Enter');
  expect(screen.getByRole('alert')).toHaveTextContent(words);
  expect(secretOf('API_KEY')).toBeUndefined();
  expect(container.innerHTML).not.toContain(VALUE);
});

it('takes a held value once the form is one it is right in', () => {
  const { rerender } = show('hex');
  type(VALUE);
  press('Enter');
  expect(screen.getByRole('alert')).toHaveTextContent(/isn’t hex/);
  rerender(nodeOf('base64'));
  expect(screen.getByRole('alert')).toHaveTextContent(/isn’t Base64/);
  expect(secretOf('API_KEY')).toBeUndefined();
  rerender(nodeOf('text'));
  expect(secretOf('API_KEY')).toBe(VALUE);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('img', { name: 'API_KEY has a value' })).toBeInTheDocument();
});

it('takes it in place of the old one under Change…, too', () => {
  setSecret('API_KEY', '00ff');
  const { rerender } = show('hex');
  choose('Change…');
  type('+/+/');
  press('Enter');
  expect(secretOf('API_KEY')).toBe('00ff');
  rerender(nodeOf('base64'));
  expect(secretOf('API_KEY')).toBe('+/+/');
  expect(screen.getByRole('img', { name: 'API_KEY has a value' })).toBeInTheDocument();
});

it('says when a value that is set isn’t in the form chosen after it', () => {
  setSecret('API_KEY', VALUE);
  const { rerender } = show();
  expect(screen.queryByRole('alert')).toBeNull();
  rerender(nodeOf('hex'));
  expect(screen.getByRole('alert')).toHaveTextContent(/isn’t hex/);
});

it('Change… asks for a new value, and keeps the old one until there is one', () => {
  setSecret('API_KEY', VALUE);
  show();
  choose('Change…');
  type('other');
  press('Escape');
  expect(secretOf('API_KEY')).toBe(VALUE);
  expect(screen.getByRole('img')).toBeInTheDocument();
  choose('Change…');
  type('other');
  press('Enter');
  expect(secretOf('API_KEY')).toBe('other');
});

/** Presses *Generate…* and its dialog's main button. The value there */
async function generate(): Promise<string> {
  let answer: (isMade: boolean) => void = () => undefined;
  mockAsk.mockReturnValue(new Promise<boolean>(resolve => (answer = resolve)));
  fireEvent.click(screen.getByRole('button', { name: 'Generate…' }));
  const asked = mockAsk.mock.lastCall?.[0] as {
    title: string;
    content: ReactNode;
    running: () => Promise<unknown>;
  };
  expect(asked.title).toBe('Generate API_KEY');
  const dialog = render(asked.content);
  const box = screen.getByLabelText<HTMLTextAreaElement>('The value');
  await waitFor(() => expect(box.value).toHaveLength(20));
  const made = box.value;
  await act(() => asked.running());
  dialog.unmount();
  await act(() => Promise.resolve(answer(true)));
  return made;
}

it('generates a value where there is none, or through Change…, and only for text', async () => {
  const { container, rerender } = show('hex');
  const button = () => screen.queryByRole('button', { name: 'Generate…' });
  expect(button()).toBeNull();
  rerender(nodeOf('text'));
  const first = await generate();
  expect(secretOf('API_KEY')).toBe(first);
  await waitFor(() => expect(button()).toBeNull());
  expect(container.innerHTML).not.toContain(first);
  choose('Change…');
  const second = await generate();
  expect(second).not.toBe(first);
  expect(secretOf('API_KEY')).toBe(second);
  await waitFor(() => expect(button()).toBeNull());
  choose('Change…');
  type(VALUE);
  expect(button()).toBeNull();
});

it('Forget… asks first', async () => {
  const forget = () => act(() => Promise.resolve(choose('Forget…')));
  setSecret('API_KEY', VALUE);
  show();
  mockAsk.mockResolvedValueOnce(null).mockResolvedValueOnce(true);
  await forget();
  expect(secretOf('API_KEY')).toBe(VALUE);
  await forget();
  expect(secretOf('API_KEY')).toBeUndefined();
  expect(screen.getByLabelText('The value of API_KEY')).toBeInTheDocument();
});

it('is a field whose text no browser keeps', () => {
  show();
  fireEvent.click(screen.getByLabelText('The value of API_KEY'));
  expect(editor()).toHaveAttribute('autocomplete', 'one-time-code');
  expect(editor().closest('form')).toHaveAttribute('autocomplete', 'off');
});

it('a picture has nothing of what is being typed', () => {
  const { container } = show();
  type(VALUE);
  const stand = editor().closest('[data-export-text]');
  expect(stand).toHaveAttribute('data-export-text', 'Type or paste the value');
  expect(container.querySelectorAll('textarea')).toHaveLength(1);
});

describe('with a .env file', () => {
  const FILE: SecretsFile = { name: '.env', path: 'C:\\work\\.env' };
  const read = (values: Record<string, string>, file = FILE) =>
    act(() => takeSecretsFile(file, { values: new Map(Object.entries(values)), refused: [] }));
  const labels = () => mockMenu?.map(({ label }) => label);

  it('says where the value is from, and offers another one to type, but not to forget it', () => {
    const { container } = show();
    read({ API_KEY: VALUE });
    expect(container.textContent).toContain('From .env');
    expect(container.innerHTML).not.toContain(VALUE);
    expect(container.innerHTML).not.toContain('work');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(labels()).toEqual([
      'Type another value…',
      'Keep in this document…',
      CHANGE,
      'Don’t use the .env file',
    ]);
    choose('Type another value…');
    type('typed');
    press('Enter');
    expect(secretOf('API_KEY')).toBe('typed');
    expect(container.textContent).toContain('Kept until you close');
    expect(labels()).toEqual([
      'Change…',
      'Keep in this document…',
      'Forget…',
      CHANGE,
      'Don’t use the .env file',
    ]);
  });

  it('forgets a typed value for the one in the file, and says so', async () => {
    show();
    read({ API_KEY: VALUE });
    act(() => setSecret('API_KEY', 'typed'));
    mockAsk.mockResolvedValue(true);
    act(() => mockMenu?.find(({ label }) => label === 'Forget…')?.onAction());
    await waitFor(() => expect(secretOf('API_KEY')).toBe(VALUE));
    expect(mockAsk.mock.calls[0][0]).toMatchObject({
      content: 'Then the value in .env is used.',
    });
  });

  it.each([
    [{ ...FILE }, 'API_KEY isn’t in .env'],
    [{ ...FILE, unreadLine: 7 }, 'API_KEY isn’t in .env, and line 7 can’t be read'],
    [{ ...FILE, problem: 'gone' }, '.env isn’t there any more'],
    [{ ...FILE, problem: 'notUtf8' }, '.env isn’t UTF-8 text'],
    [{ name: '.env', isOnlyHeld: true, problem: 'changed' }, '.env has changed: choose it again'],
  ] satisfies [SecretsFile, string][])('without a value there is the field: %j', (file, says) => {
    const { container } = show();
    read({}, file);
    expect(container.textContent).toContain(says);
    expect(screen.getByLabelText('The value of API_KEY')).toBeTruthy();
  });

  it('says how long a value is there only once there is one', () => {
    const { container } = show();
    expect(container.textContent).not.toContain('Kept until');
    act(() => setSecret('API_KEY', VALUE));
    expect(container.textContent).toContain('Kept until you close the document');
    act(() => forgetSecret('API_KEY'));
    expect(container.textContent).not.toContain('Kept until');
  });

  it('says how long a file is there that the browser can’t find again', () => {
    const { container } = show();
    read({ API_KEY: VALUE }, { name: '.env', isOnlyHeld: true });
    expect(container.textContent).toContain('From .env, until you close the document');
  });

  it('asks the browser for its permission by a press', () => {
    const { container } = show();
    act(() => takeSecretsFile({ name: '.env', problem: 'permission' }));
    expect(container.textContent).toContain('The browser needs your permission to read .env again');
    expect(mockPermit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Grant' }));
    expect(mockPermit).toHaveBeenCalledTimes(1);
  });

  it('in Restricted Mode there is none to take, and the node says so until a value is typed', () => {
    act(() => useDocStore.getState().set({ isTrusted: false }));
    const { container } = show();
    expect(container.textContent).toContain('No kept or .env values in Restricted Mode');
    expect(labels()).toEqual([]);
    act(() => setSecret('API_KEY', VALUE));
    expect(container.textContent).not.toContain('Restricted Mode');
    act(() => useDocStore.getState().set({ isTrusted: true }));
    expect(labels()).toContain(TAKE);
  });

  it('names the line that it doesn’t fill in, and not its text', () => {
    const { container } = show();
    act(() =>
      takeSecretsFile(FILE, {
        values: new Map(),
        refused: [{ name: 'API_KEY', line: 4, why: 'fillsIn' }],
      })
    );
    expect(container.textContent).toContain('Line 4 uses ${…} or $(…), which BinEye doesn’t');
  });

  it('what is being typed goes on when the file brings a value, and comes before it', () => {
    show();
    act(() => takeSecretsFile(FILE));
    type('half');
    read({ API_KEY: VALUE });
    expect(editor()).toHaveValue('half');
    press('Enter');
    expect(secretOf('API_KEY')).toBe('half');
  });

  it('a held text stays in its field when the file brings a value', () => {
    show('hex');
    type('zz');
    press('Enter');
    read({ API_KEY: '00ff' });
    expect(screen.getByLabelText('The value of API_KEY')).toBeTruthy();
    expect(secretOf('API_KEY')).toBe('00ff');
  });
});

describe('with the secrets of this device', () => {
  const labels = () => mockMenu?.map(({ label }) => label);
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const read = (state: DeviceSecrets['state'], allowed: string[], value?: string) =>
    act(() =>
      takeDeviceSecrets({
        state,
        ids: new Map([['API_KEY', 'id-1']]),
        allowed: new Set(allowed),
        values: new Map(value === undefined ? [] : [['API_KEY', value]]),
      })
    );
  beforeEach(() => {
    mockHasDevice = true;
    mockKeep.mockReset();
    mockAllow.mockReset();
  });
  afterAll(() => {
    mockHasDevice = false;
  });

  it('offers to keep a value once one is typed, on the node and in its menu', async () => {
    const { container } = show();
    expect(container.textContent).not.toContain('Keep on this device');
    act(() => setSecret('API_KEY', VALUE));
    expect(container.textContent).toContain('Kept until you close');
    expect(labels()).toEqual([
      'Change…',
      'Keep on this device',
      'Keep in this document…',
      'Forget…',
      TAKE,
    ]);
    press('Keep');
    const places = screen.getAllByRole('menuitem').map(({ textContent }) => textContent);
    expect(places).toEqual(['On this device', 'In this document…']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'On this device' }));
    await waitFor(() => expect(mockKeep).toHaveBeenCalledWith('API_KEY'));
    expect(screen.queryByRole('menu')).toBeNull();
    press('Keep');
    fireEvent.click(screen.getByRole('menuitem', { name: 'In this document…' }));
    expect(mockInDocument).toHaveBeenCalledWith('keep', 'API_KEY');
  });

  it('has the device alone on its button where the document’s block is a newer one', async () => {
    show();
    act(() => takeDocumentSecrets({ state: 'newer', names: new Set(['API_KEY']) }));
    act(() => setSecret('API_KEY', VALUE));
    press('Keep on this device');
    await waitFor(() => expect(mockKeep).toHaveBeenCalledWith('API_KEY'));
  });

  it('says that a value is kept, and can leave it or have another one typed', () => {
    const { container } = show();
    read('ready', ['id-1'], VALUE);
    expect(container.textContent).toContain('Kept on this device');
    expect(container.innerHTML).not.toContain(VALUE);
    expect(labels()).toEqual([
      'Type another value…',
      'Keep in this document…',
      'Don’t use it here',
      TAKE,
    ]);
  });

  it('offers one that this document may not use yet, with the field to type in', async () => {
    const { container } = show();
    read('locked', []);
    expect(container.textContent).toContain('API_KEY is kept on this device');
    expect(screen.getByLabelText('The value of API_KEY')).toBeTruthy();
    expect(labels()).toEqual(['Use it here', TAKE]);
    press('Use it here');
    await waitFor(() => expect(mockAllow).toHaveBeenCalledWith('API_KEY'));
  });

  it('says that it’s locked, or can’t be opened, and what can be done', () => {
    const { container } = show();
    read('locked', ['id-1']);
    expect(container.textContent).toContain('Kept on this device, locked');
    expect(screen.getByRole('button', { name: 'Unlock…' })).toBeInTheDocument();
    read('keyLost', ['id-1']);
    expect(container.textContent).toContain('can’t be opened');
    // Only the desktop's Settings have them
    expect(screen.queryByRole('button', { name: 'Settings' })).toBeNull();
    mockHost = 'desktop';
    read('failed', ['id-1']);
    expect(screen.getByRole('button', { name: 'Settings' })).toBeInTheDocument();
    mockHost = 'vscode';
  });

  it('says why the file has none, and what the device has', () => {
    const { container } = show();
    act(() =>
      takeSecretsFile({ name: '.env', path: '/w/.env' }, { values: new Map(), refused: [] })
    );
    read('ready', []);
    expect(container.textContent).toContain('API_KEY isn’t in .env');
    expect(container.textContent).toContain('API_KEY is kept on this device');
  });

  it('a forgotten value gives its place to the one kept, and says so', async () => {
    show();
    read('ready', ['id-1'], 'kept');
    act(() => setSecret('API_KEY', VALUE));
    mockAsk.mockResolvedValue(true);
    act(() => mockMenu?.find(({ label }) => label === 'Forget…')?.onAction());
    await waitFor(() => expect(secretOf('API_KEY')).toBe('kept'));
    expect(mockAsk.mock.calls[0][0]).toMatchObject({
      content: 'Then the value kept on this device is used.',
    });
  });
});

describe('with the secrets that the document keeps', () => {
  const labels = () => mockMenu?.map(({ label }) => label);
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const names = new Set(['API_KEY']);
  const locked = () => act(() => takeDocumentSecrets({ state: 'locked', names }));
  const opened = () => act(() => openDocumentSecrets(new Map([['API_KEY', VALUE]])));
  const keptOnDevice = () =>
    act(() =>
      takeDeviceSecrets({
        state: 'ready',
        ids: new Map([['API_KEY', 'id-1']]),
        allowed: new Set(['id-1']),
        values: new Map([['API_KEY', 'kept']]),
      })
    );
  beforeEach(() => mockInDocument.mockReset());

  it('offers to keep a typed value in it, on the node where there is no device to keep it on', () => {
    show();
    act(() => setSecret('API_KEY', VALUE));
    expect(labels()).toEqual(['Change…', 'Keep in this document…', 'Forget…', TAKE]);
    press('Keep in this document…');
    expect(mockInDocument).toHaveBeenCalledWith('keep', 'API_KEY');
  });

  it('locked, it has the field and Unlock…', () => {
    const { container } = show();
    locked();
    expect(container.textContent).toContain('Kept in this document, locked');
    expect(screen.getByLabelText('The value of API_KEY')).toBeInTheDocument();
    expect(labels()).toEqual([
      'Take it out of the document…',
      'Change the document’s password…',
      TAKE,
    ]);
    press('Unlock…');
    expect(mockInDocument).toHaveBeenCalledWith('unlock');
  });

  it('open, it says so, and can take it out', () => {
    const { container } = show();
    locked();
    opened();
    expect(container.textContent).toContain('Kept in this document');
    expect(container.innerHTML).not.toContain(VALUE);
    expect(labels()).toEqual([
      'Type another value…',
      'Take it out of the document…',
      'Change the document’s password…',
      TAKE,
    ]);
    choose('Take it out of the document…');
    expect(mockInDocument).toHaveBeenCalledWith('take', 'API_KEY');
  });

  it('another value typed over it can take its place, or be forgotten for it', async () => {
    const { container } = show();
    locked();
    opened();
    act(() => setSecret('API_KEY', 'other'));
    expect(container.textContent).toContain('Kept until you close');
    expect(labels()).toContain('Keep in this document…');
    mockAsk.mockResolvedValue(true);
    choose('Forget…');
    await waitFor(() => expect(secretOf('API_KEY')).toBe(VALUE));
    expect(mockAsk.mock.calls[0][0]).toMatchObject({
      content: 'Then the value kept in this document is used.',
    });
  });

  it('one line says that it’s on this device as well', () => {
    const { container } = show();
    locked();
    keptOnDevice();
    expect(container.textContent).toContain('Kept on this device and in this document');
    expect(screen.queryByRole('button', { name: 'Unlock…' })).toBeNull();
  });

  it.each([
    ['damaged', true],
    ['newer', false],
  ] as const)('a block that is %s says so', (state, canReplace) => {
    const { container } = show();
    act(() => takeDocumentSecrets({ state, names }));
    expect(container.textContent).toMatch(state === 'damaged' ? /are damaged/ : /newer version/);
    act(() => setSecret('API_KEY', VALUE));
    expect(labels()?.includes('Keep in this document…')).toBe(canReplace);
  });
});
