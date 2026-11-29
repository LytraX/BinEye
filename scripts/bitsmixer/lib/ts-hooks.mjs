// Lets plain Node import the shared TypeScript (op-spec.ts, chain-spec.ts, the document format) as
// the bundlers resolve it: a relative import from a .ts file without an extension is that file's
// .ts. Node strips the types itself. Imported for its effect, before the first TypeScript import.
import { registerHooks } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO } from './ops.mjs';

registerHooks({
  resolve(specifier, context, next) {
    if (
      /^\.\.?\//.test(specifier) &&
      !path.extname(specifier) &&
      context.parentURL?.endsWith('.ts')
    ) {
      return next(`${specifier}.ts`, context);
    }
    return next(specifier, context);
  },
});

/** A module of the repo by its path from the repo's root */
export function importRepo(rel) {
  return import(pathToFileURL(path.join(REPO, rel)).href);
}
