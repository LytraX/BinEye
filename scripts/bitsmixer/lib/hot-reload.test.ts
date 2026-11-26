/** @jest-environment node */
import path from 'node:path';
import { isPlainStylesheet, reachesBitsMixer, type HotModule } from './hot-reload';

const repo = path.resolve('/repo');
const mod = (rel: string | null, importers: HotModule[] = []): HotModule => ({
  file: rel === null ? null : path.join(repo, rel),
  importers,
});

describe('BitsMixer’s modules are never hot-swapped (task 141 fix 2)', () => {
  it('reloads for a change inside BitsMixer’s folders', () => {
    expect(
      reachesBitsMixer(repo, [mod('src-app/features/tools/bitsmixer/stores/bm-settings.ts')])
    ).toBe(true);
    expect(
      reachesBitsMixer(repo, [mod('src-shared/typescript/tools/bitsmixer/client/client.ts')])
    ).toBe(true);
  });

  it('reloads for a shared module that a BitsMixer module imports, however far up', () => {
    const doc = mod('src-app/features/tools/bitsmixer/features/document/document.ts');
    const glue = mod('src-shared/typescript/format/bitsmixer/schema.ts', [
      mod('src-shared/typescript/format/words/x.ts', [doc]),
    ]);
    expect(reachesBitsMixer(repo, [glue])).toBe(true);
    // The ops' virtual module has no file: its importers decide
    expect(reachesBitsMixer(repo, [mod(null, [doc])])).toBe(true);
  });

  it('leaves a hot update that never reaches BitsMixer alone (Words, the app shell)', () => {
    const app = mod('src-app/app.tsx');
    const words = mod('src-app/features/tools/words/stores/words.ts', [
      mod('src-app/features/tools/words/words.tsx', [app]),
    ]);
    expect(reachesBitsMixer(repo, [words])).toBe(false);
  });

  it('ends on an import cycle', () => {
    const a: HotModule = { file: path.join(repo, 'src-app/a.ts'), importers: [] };
    const b: HotModule = { file: path.join(repo, 'src-app/b.ts'), importers: [a] };
    (a.importers as HotModule[]).push(b);
    expect(reachesBitsMixer(repo, [a])).toBe(false);
  });

  it('a folder whose name only starts like BitsMixer’s is another folder', () => {
    expect(reachesBitsMixer(repo, [mod('src-app/features/tools/bitsmixer-old/x.ts')])).toBe(false);
  });

  it('tells a plain stylesheet (swapped in place) from a CSS module (a script)', () => {
    expect(isPlainStylesheet('a/b/theme.scss')).toBe(true);
    expect(isPlainStylesheet('a/b/x.css')).toBe(true);
    expect(isPlainStylesheet('a/b/bm-node.module.scss')).toBe(false);
    expect(isPlainStylesheet('a/b/x.ts')).toBe(false);
  });
});
