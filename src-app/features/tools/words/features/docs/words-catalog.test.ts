/**
 * @jest-environment node
 */
import { runProgram } from '@shared/headless/test-documents';
import { paletteEntries } from '@/words/features/calculator/node-types/palette';
import { callTool } from '@shared/mcp/test-calls';
import { wordsPages } from '@/words/features/docs/test-reference';
import { NODE_TYPE_IDS } from '@shared/tools/words/node-types/type-ids';

/** BitsMixer's page of the one id both tools have */
const REROUTE = {
  ...{ address: '/help/en/reference/bitsmixer/nodes/reroute', title: 'Reroute', kind: 'node' },
  ...{ names: [], line: 'A dot in a wire.', text: '', sections: [] },
};
const node = (page: string, title: string) => ({
  ...REROUTE,
  address: `/help/en/reference/bitsmixer/nodes/${page}`,
  title,
});
const SLOTS = { key: { id: 'slot1', to: 'slot256' }, name: 'Slot 1 to Slot 256', type: 'bytes' };
const TEMPLATE = {
  ...REROUTE,
  ...{ address: '/help/en/reference/bitsmixer/text/template', title: 'Template', kind: 'op' },
  ...{ id: 'text.template.fill', sections: [{ title: 'Inputs', fields: [SLOTS] }] },
};
// BitsMixer's after Words', where a page that only ends alike would be found first
const PAGES = JSON.stringify([
  ...(JSON.parse(wordsPages()) as object[]),
  ...[REROUTE, node('number', 'Number input'), node('input', 'Input'), TEMPLATE],
]);

interface Found {
  tool: string;
  id: string;
  kind: string;
  category?: string;
}

interface Page {
  tool: string;
  add_node: { type: string; params?: Record<string, unknown> };
  text?: string;
  sections: {
    title: string;
    fields?: { id?: string; name: string; takes?: string; values?: { id: unknown }[] }[];
  }[];
}

const ask = async <Reply>(name: string, args: object) =>
  (await callTool<Reply>(name, args, { resources: { 'reference.json': PAGES } })).reply;

const found = async (args: object) => (await ask<{ found: Found[] }>('find_ops', args)).found;
const places = (list: Found[], tool: string) =>
  list.flatMap((one, i) => (one.tool === tool ? [i] : []));

describe('find_ops', () => {
  it('finds a calculator’s node by its name, its sign and what its group is', async () => {
    const gates = await found({ words: 'and gate' });
    expect(gates[0]).toMatchObject({ tool: 'words', kind: 'node', category: 'logic' });
    expect(gates.slice(0, 5).map(({ id }) => id)).toContain('operation.bitwise-and');
    expect((await found({ words: 'full adder' }))[0].id).toBe('operation.full-adder');
    expect((await found({ words: 'TRUNC' })).map(({ id }) => id)).toContain('operation.truncate');
    expect((await found({ words: 'number link' }))[0].id).toBe('number.link');
  });

  it.each(['xor', 'add', 'reverse bytes', 'sha-256 hash', 'led', ''])(
    'has each tool’s best among the first of “%s”, where it has any',
    async words => {
      const list = await found({ words, limit: 100 });
      for (const tool of ['bitsmixer', 'words']) {
        const own = await found({ words, tool });
        expect(own.every(one => one.tool === tool)).toBe(true);
        if (own.length) expect(list.findIndex(one => one.id === own[0].id)).toBeLessThan(5);
      }
    }
  );

  it('gives each tool’s in turn where they have as many of the words', async () => {
    const list = await found({ words: 'xor' });
    expect(places(list, 'words').length).toBeGreaterThan(1);
    expect(places(list, 'words')[0]).toBeLessThan(2);
    const short = await found({ words: 'sha-256 hash of a number', limit: 3 });
    expect(new Set(short.map(({ tool }) => tool))).toEqual(new Set(['bitsmixer', 'words']));
  });
});

describe('describe_op', () => {
  it('knows every entry of the calculator’s sidebar, and the edits take each as a type', async () => {
    const keys = paletteEntries().map(({ key }) => key);
    expect([...NODE_TYPE_IDS].sort()).toEqual([...keys].sort());
    for (const { id } of await found({ words: '', tool: 'words', limit: 100 }))
      expect(keys).toContain(id);
  });

  it('gives the ids of the settings and of their values, and what add_node takes', async () => {
    const page = await ask<Page>('describe_op', { id: 'operation.truncate' });
    expect(page).toMatchObject({
      tool: 'words',
      add_node: { type: 'operation.truncate', params: { targetBits: 8 } },
    });
    const [to] = page.sections.find(({ title }) => title === 'Settings')?.fields ?? [];
    expect(to).toMatchObject({ id: 'targetBits', name: 'To' });
    expect(to.values?.slice(0, 2)).toEqual([
      { id: 8, name: '8 bits' },
      { id: 16, name: '16 bits' },
    ]);
  });

  it('says what every setting takes', async () => {
    const without = [];
    for (const id of NODE_TYPE_IDS) {
      const { sections } = await ask<Page>('describe_op', { id, tool: 'words' });
      const settings = sections.find(({ title }) => title === 'Settings')?.fields ?? [];
      without.push(
        ...settings
          .filter(field => field.id !== undefined && !field.takes)
          .map(f => `${id}: ${f.id}`)
      );
    }
    // A link's sign is its sheet's, which the page has no node of
    expect(without).toEqual(['number.link: signed']);
  });

  it.each([
    ['input.number', 'Number input'],
    ['input.hex', 'Input'],
  ])('gives BitsMixer’s page for %s, a type add_node takes', async (id, name) => {
    expect(await ask<Page>('describe_op', { id })).toMatchObject({
      ...{ tool: 'bitsmixer', name, add_node: { type: id } },
    });
  });

  it('names a Template’s inputs as the edits do, by its slots', async () => {
    const { sections } = await ask<Page>('describe_op', { id: 'text.template.fill' });
    const [field] = sections[0].fields ?? [];
    expect(field).toMatchObject({ id: 'slot:NAME' });
    expect(field).not.toHaveProperty('to');
  });

  it('gives BitsMixer’s page for an id both have, says so, and Words’ when asked', async () => {
    const both = await ask<Page>('describe_op', { id: 'reroute' });
    expect(both).toMatchObject({ tool: 'bitsmixer', add_node: { type: 'reroute' } });
    expect(both.text).toContain('tool words');
    expect(await ask<Page>('describe_op', { id: 'reroute', tool: 'words' })).toMatchObject({
      tool: 'words',
      add_node: { type: 'reroute', params: { directions: { in: 180, out: 0 } } },
    });
  });
});

it('an id neither has is told with the nearest of both', async () => {
  const near = async (id: string) => (await ask<Page>('describe_op', { id })).error?.text;
  expect(await near('operation.truncat')).toContain('The nearest: operation.truncate');
  expect(await near('hash.sha2.digets')).toContain('The nearest: hash.sha2.digest');
});

describe('ops, on the command line', () => {
  const ops = (...words: string[]) =>
    runProgram({ resources: { 'reference.json': PAGES } }, ['ops', ...words]);

  it('finds the calculator’s nodes too, marked, and lists them only when searched for', async () => {
    const { stdout, exitCode } = await ops('truncate');
    expect(exitCode).toBe(0);
    expect(stdout).toMatch(/^ {2}operation\.truncate +Truncate \(Words\)\. Keeps/m);
    expect((await ops()).stdout).not.toContain('(Words)');
  });

  it('prints a node’s page, and the nearest ids for one that isn’t there', async () => {
    expect((await ops('--id', 'operation.truncate')).stdout).toContain('TRUNCATE (TRUNC)');
    const { stderr, exitCode } = await ops('--id', 'operation.truncat');
    expect([exitCode, stderr.includes('The nearest: operation.truncate')]).toEqual([2, true]);
  });
});
