/** Loads a module of the app for the documentation's build. It imports by aliases, so Vite's runner does */
import path from 'node:path';
import { runnerImport, type Plugin } from 'vite';
import tsconfigPaths from 'vite-tsconfig-paths';
import { REPO } from '../bitsmixer/lib/ops.mjs';

/** `file` by its path from the repo's root; with it, the files it's made from */
export async function appModule<Module>(
  file: string,
  plugins: Plugin[] = []
): Promise<{ module: Module; files: string[] }> {
  const { module, dependencies } = await runnerImport<Module>(path.join(REPO, file), {
    configFile: false,
    root: REPO,
    logLevel: 'warn',
    plugins: [tsconfigPaths({ root: REPO, projects: ['tsconfig.json'] }), ...plugins],
  });
  return { module, files: [file, ...dependencies].map(each => path.resolve(REPO, each)) };
}
