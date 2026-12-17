/** A small file as text: null for one over `max` bytes, or that isn't UTF-8 */
export function readTextFile(file: string, size: number, max: number): string | null {
  if (size > max) return null;
  if (!size) return '';
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bineyeHost.readFile(file, 0, size));
  } catch {
    return null;
  }
}
