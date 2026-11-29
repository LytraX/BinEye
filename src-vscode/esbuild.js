const esbuild = require('esbuild');

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');
const testHooks = process.env.BM_LIBRARY_TEST_HOOKS === '1';

// A shipped build never carries a test hook
if (production && testHooks) {
  console.error(
    'esbuild: BM_LIBRARY_TEST_HOOKS is for test builds: a --production build refuses it'
  );
  process.exit(1);
}

async function main() {
  const options = {
    bundle: true,
    format: 'cjs',
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    platform: 'node',
    logLevel: 'warning',
    // The chain library's test pause (library-host.ts): only a test build made with
    // BM_LIBRARY_TEST_HOOKS=1, for its proofs; false elsewhere, so the minifier drops it
    define: { BM_LIBRARY_TEST_HOOKS: testHooks ? 'true' : 'false' },
    plugins: [
      /* add to the end of plugins array */
      esbuildProblemMatcherPlugin,
    ],
  };
  const contexts = [
    // './bm-selftest.js' stays a require of its own file, loaded only by BitsMixer's self-test
    await esbuild.context({
      ...options,
      entryPoints: ['src/extension.ts'],
      outfile: 'out/extension.js',
      external: ['vscode', './bm-selftest.js'],
    }),
    // BitsMixer's self-test (test only; .vscodeignore leaves it out of the .vsix)
    await esbuild.context({
      ...options,
      entryPoints: ['src/bm-selftest.ts'],
      outfile: 'out/bm-selftest.js',
      external: ['vscode'],
    }),
  ];
  for (const ctx of contexts) {
    if (watch) {
      await ctx.watch();
    } else {
      await ctx.rebuild();
      await ctx.dispose();
    }
  }
}

/**
 * @type {import('esbuild').Plugin}
 */
const esbuildProblemMatcherPlugin = {
  name: 'esbuild-problem-matcher',

  setup(build) {
    build.onStart(() => {
      console.log('[watch] build started');
    });
    build.onEnd(result => {
      result.errors.forEach(({ text, location }) => {
        console.error(`✘ [ERROR] ${text}`);
        if (location == null) return;
        console.error(`    ${location.file}:${location.line}:${location.column}:`);
      });
      console.log('[watch] build finished');
    });
  },
};

main().catch(e => {
  console.error(e);
  process.exit(1);
});
