export interface WordsSettings {
  sheets: {
    calculator: {
      dragLock: boolean;
      /** The Export menu's PNG scale (1–4); 2 when an older stored value has none */
      exportPngScale: number;
    };
  };
}
