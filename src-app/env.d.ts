interface ImportMetaEnv {
  readonly VITE_API_URL: string;
  /** '1': the chain library's debug handle in a production build (its proofs only) */
  readonly VITE_BM_LIBRARY_PROBE?: string;
  // add other VITE_… vars here, e.g.
  // readonly VITE_OTHER_FLAG: boolean
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
