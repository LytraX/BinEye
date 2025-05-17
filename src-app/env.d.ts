interface ImportMetaEnv {
  readonly VITE_API_URL: string;
  // add other VITE_… vars here, e.g.
  // readonly VITE_OTHER_FLAG: boolean
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
