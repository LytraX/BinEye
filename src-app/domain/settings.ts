export interface WordsSettings {
  sheets: {
    calculator: {
      dragLock: boolean;
      /** The Export menu's PNG scale (1–4); absent in older stored values, read as 2 */
      exportPngScale?: number;
    };
  };
}
