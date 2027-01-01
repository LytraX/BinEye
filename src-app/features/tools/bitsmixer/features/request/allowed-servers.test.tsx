/** What the document may send without a question, and Remove */
import '@i18n';
import { act, render, screen } from '@testing-library/react';
import { fakeRequests } from '@shared/tools/bitsmixer/requests-test-utils';
import { requests, type RequestPlace } from '@shared/tools/bitsmixer/requests';
import { allowedServers } from './allowed-servers';
import { openDocument } from './tell-own';

const own = (address: string, place: RequestPlace, files: string[] = []) => ({
  method: 'POST',
  address: [{ text: address }],
  secrets: [{ secret: 'API_KEY', place }],
  files,
});

beforeEach(() => void Object.assign(globalThis, fakeRequests()));
afterEach(() => void Reflect.deleteProperty(globalThis, 'bmRequests'));

test('nothing is there when nothing is allowed, or no host sends', async () => {
  expect(await allowedServers()).toBeNull();
  Reflect.deleteProperty(globalThis, 'bmRequests');
  expect(await allowedServers()).toBeNull();
});

test('each server with what goes there, and each goes by its Remove', async () => {
  const theirs = [
    own('https://api.example.com/items', { in: 'header', name: 'X-API-Key' }, ['C:\\a.bin']),
    own('http://localhost:8080/new', { in: 'body' }),
  ];
  await requests({ op: 'allow', ...openDocument(), own: theirs, fromValues: true });
  const { container } = render(await allowedServers());
  const names = () => screen.queryAllByRole('button').map(b => b.getAttribute('aria-label'));
  expect(container).toHaveTextContent('API_KEY in the header X-API-Key');
  expect(container).toHaveTextContent('The file C:\\a.bin');
  expect(container).toHaveTextContent('API_KEY in the body, for POST /new');
  expect(names()).toEqual([
    'Remove https://api.example.com',
    'Remove http://localhost:8080',
    'Remove Servers that a value gives',
  ]);
  for (const left of [2, 1, 0]) {
    screen.getAllByRole('button')[0].click();
    await act(() => new Promise(resolve => setTimeout(resolve, 0)));
    expect(names()).toHaveLength(left);
  }
  expect(container).toBeEmptyDOMElement();
});
