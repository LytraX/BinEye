import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { SecretChoices } from './secret-choices';

const A = 'doc file:///a.bitsmixer.bineye';
const B = 'doc file:///b.bitsmixer.bineye';
const env = path.resolve('/project/.env');

describe('what a document may take its secrets from', () => {
  let storage: string;
  const onDisk = () => path.join(storage, 'bitsmixer', 'secret-choices.json');
  beforeEach(async () => {
    storage = await fs.mkdtemp(path.join(os.tmpdir(), 'bineye-choices-'));
  });
  afterEach(() => fs.rm(storage, { recursive: true, force: true }));

  it('is kept for its own file, with ids alone', async () => {
    const choices = new SecretChoices(storage);
    await choices.setFile(A, env);
    await choices.allow(A, 'id1', true);
    await choices.allow(A, 'id2', true);
    await choices.allow(A, 'id1', false);
    const again = new SecretChoices(storage);
    expect(await again.file(A)).toBe(env);
    expect(await again.secrets(A)).toEqual(['id2']);
    expect(await again.file(B)).toBeNull();
    expect(await again.secrets(B)).toEqual([]);
    expect(JSON.parse(await fs.readFile(onDisk(), 'utf8'))).toEqual({
      [A]: { file: env, secrets: ['id2'] },
    });
  });

  it('goes along with Save As, and replaces what the other file had', async () => {
    const choices = new SecretChoices(storage);
    await choices.allow(B, 'old', true);
    await choices.setFile(A, env);
    await choices.copy(A, B);
    expect(await choices.file(B)).toBe(env);
    expect(await choices.secrets(B)).toEqual([]);
    await choices.forget(A);
    await choices.copy(A, B);
    expect(JSON.parse(await fs.readFile(onDisk(), 'utf8'))).toEqual({});
  });

  it('drops the ids that the document has no use for', async () => {
    const choices = new SecretChoices(storage);
    await choices.allow(A, 'id1', true);
    await choices.allow(A, 'id2', true);
    await choices.prune(A, id => id === 'id1');
    expect(await choices.secrets(A)).toEqual(['id2']);
  });

  it('keeps what two windows write at once', async () => {
    const windows = [new SecretChoices(storage), new SecretChoices(storage)];
    await Promise.all(
      Array.from({ length: 12 }, (_, i) => windows[i % 2].allow(A, `id${i}`, true))
    );
    expect(await windows[0].secrets(A)).toHaveLength(12);
  });

  it.each(['[]', '{"x y":{"file":"relative"}}', '{"x y":{"secrets":["../a"]}}', '{'])(
    'puts a file with %s aside',
    async text => {
      await fs.mkdir(path.dirname(onDisk()), { recursive: true });
      await fs.writeFile(onDisk(), text);
      expect(await new SecretChoices(storage).secrets(A)).toEqual([]);
      expect((await fs.readdir(path.dirname(onDisk()))).join()).toContain('.corrupt');
    }
  );
});
