/** What a text takes by name: at its port, in the hover, in the address, and while it is typed */
import '@i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ManifestDoc } from '@shared/format/bitsmixer/schema';
import { newRequest } from '@shared/tools/bitsmixer/projection/request';
import type { RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import { openInStores, sheetWith, xy } from '@/bitsmixer/features/document/newer-parts-test-utils';
import { namePlaceAt, useNameOffers } from '@/bitsmixer/features/completion/use-name-offers';
import { InputType } from '@/bitsmixer/features/nodes/op-node/input-type';
import { nodePortHover } from '@/bitsmixer/features/nodes/port-hover';
import { setSecret } from '@/bitsmixer/stores/secrets';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { pickEnvironment } from '@/bitsmixer/stores/variables';
import { typeValue, useValueDraft } from './draft';
import { useFilledAddress } from './named-values';

const servers = {
  ...{ id: 'servers', name: 'Server', picked: 'here' },
  variables: [
    { id: 'v-proto', name: 'proto' },
    { id: 'v-root', name: 'root' },
    { id: 'v-none', name: 'none' },
  ],
  environments: [
    { id: 'here', name: 'my laptop', values: { 'v-proto': 'http', 'v-root': 'localhost:80' } },
    { id: 'there', name: 'the server', values: { 'v-proto': 'https', 'v-root': 'example.com' } },
  ],
};
const request = (address: string) => ({
  ...{ id: 'ask', type: 'request.http', kindVersion: 1, ...xy },
  request: { ...newRequest(), address },
});

const open = (address: string, edges: object[] = []) => {
  const variables = { version: 1, groups: [servers] };
  const nodes = [request(address)];
  act(() => openInStores({ ...sheetWith(nodes, edges), variables } as unknown as ManifestDoc));
};
const asked = () => useSheetStore.getState().nodes.find(n => n.id === 'ask') as RequestNode;
const Filled = () => <output>{useFilledAddress(asked()) ?? 'as typed'}</output>;
const Port = ({ name }: { name: string }) => (
  <p>
    <InputType nodeId="ask" port={`slot:${name}`} type="text" />
  </p>
);
const hover = (port: string) => nodePortHover(useSheetStore.getState(), 'ask', port, true);

beforeAll(() => {
  Element.prototype.scrollIntoView = jest.fn();
});
beforeEach(() => useValueDraft.setState({ draft: null }));

it('a name shows its value at its port, and where it is from in the hover', () => {
  open('{{proto}}://{{root}}/{{none}}/{{other}}');
  const { container } = render(
    <>
      {['proto', 'root', 'none', 'other'].map(name => (
        <Port key={name} name={name} />
      ))}
    </>
  );
  const said = () => [...container.querySelectorAll('p')].map(p => p.textContent);
  expect(said()).toEqual(['http', 'localhost:80', 'no value', 'text']);
  expect(hover('slot:root')).toBe('Not wired: root comes from Server, my laptop.');
  act(() => void pickEnvironment({ group: 'servers', environment: 'there' }));
  expect(said()).toEqual(['https', 'example.com', 'no value', 'text']);
  expect(hover('slot:root')).toBe('Not wired: root comes from Server, the server.');
});

it('a secret is covered at its port, in its hover, in the address and in what is offered', () => {
  const [here, there] = servers.environments;
  const values = { ...here.values, 'v-root': { secret: 'HOST_KEY' } };
  const variables = {
    version: 1,
    groups: [{ ...servers, environments: [{ ...here, values }, there] }],
  };
  const nodes = [request('{{proto}}://{{root}}/')];
  act(() => openInStores({ ...sheetWith(nodes, []), variables } as unknown as ManifestDoc));
  act(() => setSecret('HOST_KEY', 'made-for-this'));
  const { container } = render(
    <>
      <Port name="root" />
      <Filled />
    </>
  );
  expect(container.querySelector('p')?.textContent).toBe('covered');
  expect(hover('slot:root')).toBe('Not wired: root comes from Server, my laptop.');
  expect(screen.getByRole('status')).toHaveTextContent('http://(covered)/');
  expect(document.body.innerHTML).not.toContain('made-for-this');
});

it('a wired name shows what the wire brings', () => {
  open('{{root}}', [
    { from: { node: 'hex', port: 'out' }, to: { node: 'ask', port: 'slot:root' } },
  ]);
  const { container } = render(<Port name="root" />);
  expect(container.querySelector('[data-bm-named-value]')).toBeNull();
  expect(hover('slot:root')).not.toMatch(/Server/);
});

it('the address is said as it is sent, also while a value is typed', () => {
  open('{{proto}}://{{root}}/{{other}}');
  render(<Filled />);
  const said = screen.getByRole('status');
  expect(said).toHaveTextContent('http://localhost:80/{{other}}');
  const at = { group: 'servers', environment: 'here', variable: 'v-root' };
  act(() => typeValue({ ...at, text: 'localhost:81', by: 'a field' }));
  expect(said).toHaveTextContent('http://localhost:81/{{other}}');
  open('https://example.com');
  expect(said).toHaveTextContent('as typed');
});

it.each([
  ['{{ro', 4, { start: 0, end: 4, typed: 'ro' }],
  ['a {{}}', 4, { start: 2, end: 6, typed: '' }],
  ['{{root}}/x', 4, { start: 0, end: 8, typed: 'ro' }],
  ['{{root}}', 8, null],
  ['{ro', 3, null],
  ['plain', 5, null],
] as const)('a name is typed in “%s” at %i: %j', (text, caret, place) => {
  expect(namePlaceAt(text, caret, 'mustache')).toEqual(place);
});

it('offers the document’s variables, and puts the marked one in its marks', () => {
  open('');
  function Box() {
    const offers = useNameOffers();
    return (
      <>
        <textarea
          onChange={event => offers.onText(event.currentTarget)}
          onKeyDown={event => void offers.onKey(event)}
        />
        {offers.menu}
      </>
    );
  }
  render(<Box />);
  const box = screen.getByRole<HTMLTextAreaElement>('textbox');
  fireEvent.change(box, { target: { value: '{{o' } });
  const offered = screen.getAllByRole('option').map(option => option.textContent);
  expect(offered).toEqual(['protohttp', 'rootlocalhost:80', 'noneno value']);
  fireEvent.keyDown(box, { key: 'ArrowDown' });
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(box).toHaveValue('{{root}}');
  expect(screen.queryByRole('option')).toBeNull();
});
