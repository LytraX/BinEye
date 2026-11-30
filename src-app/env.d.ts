interface ImportMetaEnv {
  readonly VITE_API_URL: string;
  // add other VITE_… vars here, e.g.
  // readonly VITE_OTHER_FLAG: boolean
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** Vite's define: true only in a chain library probe build (probe-mode.ts) */
declare const __BM_LIBRARY_PROBE__: boolean;
/** Vite's define: true only when the test fixture chains are built in (engine/builtin-chains.ts) */
declare const __BM_BUILTIN_FIXTURES__: boolean;
