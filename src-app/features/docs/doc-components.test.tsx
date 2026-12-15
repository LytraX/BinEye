/** What a page's components do when they're pressed: an example opens, a picture shows larger */
import '.';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { takeOpenRequests, type OpenRequest } from '@features/tools/bitsmixer/open-request';
import { docsSite } from '../../../scripts/jest/bineye-docs-site';
import { DocPageView } from './doc-page';
import { DOC_VIEWS } from './doc-components';

jest.mock('@assets/appicon.svg?react', () => () => null, { virtual: true });
jest.mock('@assets/wordsicon.svg?react', () => () => null, { virtual: true });
jest.mock('@assets/bitsmixericon.svg?react', () => () => null, { virtual: true });

/** The documents asked for, each read when the test says so */
const asked = new Map<string, (document: unknown) => void>();
jest.mock('@features/examples', () => ({
  ...jest.requireActual<object>('@features/examples'),
  readExampleDocument: (id: string) => new Promise(read => asked.set(id, read)),
}));

beforeAll(() => {
  // jsdom has no layout
  window.ResizeObserver ??= class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  } as unknown as typeof ResizeObserver;
});

it('of two examples pressed one after the other, the last one opens alone', async () => {
  const requests: OpenRequest[] = [];
  void takeOpenRequests(request => {
    requests.push(request);
    return Promise.resolve();
  });
  const page = docsSite().pages.find(
    ({ kind, body }) =>
      kind === 'op' &&
      body.filter(block => block.kind === 'component' && block.name === 'Example').length > 1
  );
  if (!page) throw new Error('no page has two examples');
  render(
    <MemoryRouter>
      <DocPageView page={page} onChoose={() => undefined} />
    </MemoryRouter>
  );
  const [first, second] = screen.getAllByRole('button', { name: 'Open in BitsMixer' });
  fireEvent.click(first);
  fireEvent.click(second);
  const [one, two] = [...asked.keys()];
  await act(async () => {
    for (const read of asked.values()) read({});
    await new Promise(done => setTimeout(done));
  });
  expect(one).not.toBe(two);
  expect(requests).toEqual([expect.objectContaining({ example: two })]);
});

describe('a picture', () => {
  const { Picture } = DOC_VIEWS;
  const data = { src: 'sheet.png', caption: 'Three nodes', width: 1200, height: 400 };
  const show = () => render(<Picture data={data} />);
  const opener = () => screen.getByRole('button', { name: /^Three nodes.*larger/ });
  const open = () => {
    opener().focus();
    fireEvent.click(opener());
    return screen.getByRole('dialog', { name: 'Three nodes' });
  };

  it('opens in a dialog, whole, and a press there switches to its full size and back', () => {
    show();
    const dialog = open();
    const image = within(dialog).getByRole('img', { name: 'Three nodes' });
    expect(image).not.toHaveAttribute('data-full');
    fireEvent.click(within(dialog).getByRole('button', { name: /full size/ }));
    expect(image).toHaveAttribute('data-full');
    fireEvent.click(within(dialog).getByRole('button', { name: /whole/ }));
    expect(image).not.toHaveAttribute('data-full');
  });

  it.each([
    ['Escape', (dialog: HTMLElement) => fireEvent.keyDown(dialog, { key: 'Escape' })],
    [
      'its own button',
      (dialog: HTMLElement) =>
        fireEvent.click(within(dialog).getByRole('button', { name: 'Close the picture' })),
    ],
    [
      'a press outside',
      () => {
        const backdrop = document.querySelector('.MuiModal-backdrop') as HTMLElement;
        fireEvent.click(backdrop);
      },
    ],
  ])('closes with %s, and the focus is on it again', (_, close) => {
    show();
    const focus = jest.spyOn(opener(), 'focus');
    const dialog = open();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    focus.mockClear();
    close(dialog);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener()).toHaveFocus();
    // The page stays where it was scrolled
    expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
  });
});
