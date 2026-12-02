/**
 * Child `node` processes for tests. `npm run` hands `.npmrc`'s `node-options` on as NODE_OPTIONS,
 * and a child inherits it. The TypeScript loader it names resolves from the repository only, so a
 * child whose working folder lies elsewhere dies on it, and the child runs plain `.js`/`.mjs`
 * that needs no loader. Every test that starts a Node child goes through here.
 */
import { spawnSync, type SpawnSyncOptions, type SpawnSyncReturns } from 'node:child_process';

// `--import ts-node-maintained/esm`, also as `--import=…`, `--require` and `--loader`
const LOADER = /(?:^|\s)--(?:import|require|loader|experimental-loader)(?:=|\s+)\S*ts-node\S*/g;

/** NODE_OPTIONS without the TypeScript loader; the other options stay */
export function childNodeOptions(options: string | undefined): string | undefined {
  const rest = options?.replace(LOADER, ' ').trim();
  return rest || undefined;
}

/** The parent's environment for a plain-JS child: no TypeScript loader in NODE_OPTIONS */
export function childEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extra };
  const options = childNodeOptions(env.NODE_OPTIONS);
  if (options === undefined) delete env.NODE_OPTIONS;
  else env.NODE_OPTIONS = options;
  return env;
}

/** Runs this Node on `args` (a script, or `-e` and its code) with the child environment */
export function spawnNode(
  args: string[],
  options: SpawnSyncOptions & { encoding: BufferEncoding }
): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, args, {
    ...options,
    env: childEnv(options.env),
  });
}
