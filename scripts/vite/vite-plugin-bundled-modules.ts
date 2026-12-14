import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

/**
 * Writes which modules the bundle really holds, for scripts/third-party-notices.mjs: the ones the
 * bundler kept code of after tree shaking, the style sheets, and the parts of Workbox in the
 * offline worker (its own bundle, which names them as `workbox:precaching:7.4.0`). Only when
 * BINEYE_BUNDLED_MODULES names a folder; a build without it isn't touched.
 */
export function bundledModules(name: string, root: string): Plugin | false {
  const folder = process.env.BINEYE_BUNDLED_MODULES;
  if (!folder) return false;
  const modules = new Set<string>();
  const workbox = new Set<string>();
  let outDir = '';
  const write = () => {
    fs.mkdirSync(folder, { recursive: true });
    const record = { modules: [...modules].sort(), workbox: [...workbox].sort() };
    fs.writeFileSync(path.join(folder, `${name}.json`), `${JSON.stringify(record, null, 1)}\n`);
  };
  return {
    name: 'bineye-bundled-modules',
    apply: 'build',
    enforce: 'post',
    generateBundle(options, bundle) {
      outDir = options.dir ?? '';
      for (const item of Object.values(bundle)) {
        if (item.type !== 'chunk') continue;
        for (const [id, module] of Object.entries(item.modules)) {
          // A style sheet leaves no code in the chunk: its text is in the CSS file
          if (module.renderedLength === 0 && !/\.(css|scss)(\?|$)/.test(id)) continue;
          // A CommonJS module's wrapper is a virtual module with the file's path in its name
          const file = id.replace(/^\0(?=\/|[A-Za-z]:)/, '').replace(/\?.*$/, '');
          modules.add(
            path.isAbsolute(file) ? path.relative(root, file).split(path.sep).join('/') : file
          );
        }
      }
      write();
    },
    // The offline worker is made after the bundle is written. A web worker's own bundle isn't
    // written by itself, so it has no folder here
    closeBundle: {
      order: 'post',
      sequential: true,
      handler() {
        if (!fs.existsSync(outDir)) return;
        for (const file of fs.readdirSync(outDir).filter(f => /^(sw|workbox-.*)\.js$/.test(f))) {
          const code = fs.readFileSync(path.join(outDir, file), 'utf8');
          for (const [, part] of code.matchAll(/workbox:([a-z-]+):\d/g)) workbox.add(part);
        }
        write();
      },
    },
  };
}
