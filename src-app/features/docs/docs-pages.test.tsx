/**
 * Every page of the documentation draws in the app, and what *Open in BitsMixer* opens is what each
 * example says; Words' examples have their own test, beside them. `npm run check-docs` has the rest:
 * the links, the text forms, the guides' limits.
 */
import '.';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { plainText } from '@shared/docs/body';
import { parseManifest } from '@shared/format/bitsmixer/parse';
import { opSpecs } from 'virtual:bitsmixer-ops';
import { docsSite } from '../../../scripts/jest/bineye-docs-site';
import { DocPageView } from './doc-page';

// The icons are Vite's `?react` SVG components, which Jest has no transform for
jest.mock('@assets/appicon.svg?react', () => () => null, { virtual: true });
jest.mock('@assets/wordsicon.svg?react', () => () => null, { virtual: true });
jest.mock('@assets/bitsmixericon.svg?react', () => () => null, { virtual: true });

beforeAll(() => {
  // jsdom has no layout
  window.ResizeObserver ??= class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  } as unknown as typeof ResizeObserver;
});

const { pages, documents } = docsSite();

it('every page draws: its title, its description and every heading', () => {
  const empty: string[] = [];
  for (const page of pages) {
    const { container, unmount } = render(
      <MemoryRouter initialEntries={[page.address]}>
        <DocPageView page={page} onChoose={() => undefined} />
      </MemoryRouter>
    );
    const shown = container.textContent ?? '';
    const ids = page.body.flatMap(block => {
      if (block.kind === 'heading') return [block.id];
      if (block.kind === 'table') return block.rowIds ?? [];
      return block.kind === 'fields' ? block.items.map(item => item.id) : [];
    });
    if (
      container.querySelector('h1')?.textContent !==
        [page.title, page.symbol].filter(Boolean).join(' ') ||
      !shown.includes(plainText(page.description)) ||
      ids.some(id => !container.querySelector(`[id="${id}"]`)) ||
      !page.body.length
    )
      empty.push(page.address);
    unmount();
  }
  expect(empty).toEqual([]);
});

it('every public op has a page, and no other', () => {
  const ids = pages.filter(page => page.kind === 'op').map(page => page.search.id);
  const publicOps = opSpecs.filter(spec => !spec.internal).map(spec => spec.id);
  expect([...ids].sort()).toEqual([...publicOps].sort());
});

describe('an example as a document', () => {
  const examples = pages.flatMap(page =>
    page.body.flatMap(block =>
      block.kind === 'component' && block.name === 'Example' ? [block.data] : []
    )
  );

  it('there is one for each example shown', () => {
    expect(examples.length).toBeGreaterThan(0);
    for (const { open } of examples) expect(documents).toHaveProperty([open]);
  });

  const inBitsmixer = examples.filter(({ drawing }) => drawing.tool === 'bitsmixer');
  /** An example on the page of a node that isn't an op: named after the tool, not an op's folder */
  const ofNode = ({ open }: { open: string }) => open.startsWith('bitsmixer/');

  it("an op's is a valid document with a monitor for each result, apart from each other", () => {
    for (const { open, drawing } of inBitsmixer.filter(example => !ofNode(example))) {
      const read = parseManifest(documents[open]);
      if (!read.success) throw new Error(`${open}: ${JSON.stringify(read)}`);
      const [sheet] = read.manifest.sheets;
      const results = drawing.nodes.filter(node => node.kind === 'result');
      const monitors = sheet.nodes.filter(node => node.type === 'monitor');
      expect([open, monitors.map(node => node.name)]).toEqual([
        open,
        results.map(node => node.title),
      ]);
      const places = sheet.nodes.map(node => `${node.x},${node.y}`);
      expect([open, new Set(places).size]).toEqual([open, sheet.nodes.length]);
    }
  });

  it("a node's is a valid document with every node drawn", () => {
    const ofNodes = inBitsmixer.filter(ofNode);
    expect(ofNodes.length).toBeGreaterThan(0);
    for (const { open, drawing } of ofNodes) {
      const read = parseManifest(documents[open]);
      if (!read.success) throw new Error(`${open}: ${JSON.stringify(read)}`);
      const chains = (read.manifest.chains ?? []) as { sheet: { nodes: { id: string }[] } }[];
      const nodes = [...read.manifest.sheets, ...chains.map(chain => chain.sheet)].flatMap<{
        id: string;
      }>(of => of.nodes);
      const missing = drawing.nodes.filter(drawn => !nodes.some(node => node.id === drawn.id));
      expect([open, missing.map(node => node.id)]).toEqual([open, []]);
    }
  });
});
