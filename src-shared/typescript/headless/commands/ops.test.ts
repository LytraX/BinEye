/**
 * @jest-environment node
 */
import { libraryFileText } from '../../format/bitsmixer/library';
import { rev, testChain } from '../../tools/bitsmixer/library/test-support';
import { runProgram } from '../test-documents';

// A page as reference.json has it, made by scripts/docs/reference.ts
const SHA2_PAGE = {
  address: '/help/en/reference/bitsmixer/ops/hash/sha2',
  title: 'SHA-2',
  id: 'hash.sha2.digest',
  names: ['sha256'],
  text: 'SHA-2\n\nA SHA-2 digest.\n',
};
const resources = { 'reference.json': JSON.stringify([SHA2_PAGE]) };

const ops = (...words: string[]) => runProgram({ resources }, ['ops', ...words]);

interface Listed {
  ops: { id: string; name: string; category: string; line: string }[];
}
const listed = async (...words: string[]) => {
  const { stdout, exitCode } = await ops(...words, '--format', 'json');
  return { exitCode, ids: (JSON.parse(stdout) as Listed).ops.map(op => op.id) };
};

describe('ops WORDS', () => {
  // The ids, names and aliases are those of the ops' op.json files
  it('lists every op for an empty word, as for none', async () => {
    const all = await ops('--format', 'json');
    expect(all.exitCode).toBe(0);
    expect((await ops('', '--format', 'json')).stdout).toBe(all.stdout);
    expect((await ops(' ', '--format', 'json')).stdout).toBe(all.stdout);
  });

  it('finds an op by its name, first', async () => {
    const { ids, exitCode } = await listed('SHA-2');
    expect(exitCode).toBe(0);
    expect(ids[0]).toBe('hash.sha2.digest');
  });

  it('finds an op by an alias', async () => {
    expect((await listed('atob')).ids[0]).toBe('encode.base64.decode');
  });

  it('finds by a part of a word', async () => {
    const { ids } = await listed('ase64');
    expect(ids).toEqual(expect.arrayContaining(['encode.base64.decode', 'encode.base64.encode']));
  });

  it('lists an op once, when one of its operations is what was found', async () => {
    const { ids } = await listed('add');
    expect(ids.filter(id => id === 'math.arithmetic.two')).toHaveLength(1);
  });

  it('prints a line for each op found: its id, its name, what it does', async () => {
    const { stdout } = await ops('atob');
    expect(stdout.split('\n')[0]).toMatch(/^ {2}encode\.base64\.decode +Base64 decode\. \S/);
  });

  it('without words, every op once, by category', async () => {
    const { ids } = await listed();
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(['hash.sha2.digest', 'math.arithmetic.two']));
    const { stdout } = await ops();
    expect(stdout.split('\n')[0]).toBe('Encode');
    expect(stdout).toContain('\n\nHash\n');
  });

  it('none found: says so, exit 1', async () => {
    const { stdout, stderr, exitCode } = await ops('zzqqxx');
    expect([stdout, exitCode]).toEqual(['', 1]);
    expect(stderr).toContain('No op is found by “zzqqxx”.');
  });
});

describe('ops --id', () => {
  it('prints the op’s page', async () => {
    const { stdout, exitCode } = await ops('--id', 'hash.sha2.digest');
    expect([stdout, exitCode]).toEqual([SHA2_PAGE.text, 0]);
  });

  it('as JSON', async () => {
    const { stdout } = await ops('--id', 'hash.sha2.digest', '--format', 'json');
    expect(JSON.parse(stdout)).toEqual({
      version: 1,
      id: 'hash.sha2.digest',
      name: 'SHA-2',
      names: ['sha256'],
      text: SHA2_PAGE.text,
    });
  });

  it('an unknown id: the nearest ids, exit 2', async () => {
    const { stdout, stderr, exitCode } = await ops('--id', 'hash.sha2.digst');
    expect([stdout, exitCode]).toEqual(['', 2]);
    expect(stderr).toContain('No op has the id “hash.sha2.digst”.');
    expect(stderr).toContain('The nearest: hash.sha2.digest');
  });

  it('with words too: a usage error', async () => {
    expect((await ops('sha', '--id', 'hash.sha2.digest')).exitCode).toBe(2);
  });
});

describe('the chains of the library', () => {
  it('are found as the library has them at each search, one added after the first too', async () => {
    const search = async (library: string[]) =>
      (await runProgram({ resources, library }, ['ops', 'Strip PEM'])).stdout;
    expect(await search([])).not.toContain('Strip PEM');
    const chain = libraryFileText({ revision: rev(1), chain: testChain(1, 'Strip PEM'), uses: [] });
    expect(await search([chain])).toContain('Strip PEM');
    expect(await search([])).not.toContain('Strip PEM');
  });
});
