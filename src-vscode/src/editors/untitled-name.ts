/**
 * The name of a new untitled document (docs/en/architecture/HOST.md#new-documents). No `vscode`
 * import: the command passes the names in use and the check for files, so this is tested alone.
 */

/** The file name ending of a BinEye Words document */
export const WORDS_DOCUMENT_EXTENSION = '.words.bineye';

/** `Untitled-<n>.words.bineye` */
export function untitledFileName(n: number): string {
  return `Untitled-${n}${WORDS_DOCUMENT_EXTENSION}`;
}

/**
 * The first `Untitled-N.words.bineye` (N from 1) that is neither in `taken` (the names of the
 * untitled documents and tabs that are open, compared without case) nor a file (`isFile`, asked
 * only for names that aren't taken).
 */
export async function nextUntitledName(
  taken: Iterable<string>,
  isFile: (name: string) => Promise<boolean>
): Promise<string> {
  const takenNames = new Set([...taken].map(name => name.toLowerCase()));
  for (let n = 1; ; n++) {
    const name = untitledFileName(n);
    if (!takenNames.has(name.toLowerCase()) && !(await isFile(name))) {
      return name;
    }
  }
}
