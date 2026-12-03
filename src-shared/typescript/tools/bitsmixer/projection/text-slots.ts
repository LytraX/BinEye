/**
 * Text with slots as the engine reads it (record/text_slots.h): `${name}`, the name
 * `[A-Za-z_][A-Za-z0-9_]*`, `$${` a literal `${`. The Tree's cells and the Template node read
 * their texts here, so a text the page takes is one the engine takes.
 */

const identifier = /^[A-Za-z_][A-Za-z0-9_]*(?![\s\S])/;

export interface TextSlotProblem {
  error: 'slotUnclosed' | 'slotName';
  position: number;
}

/**
 * The slots' names, each once, in the order of their first appearance; or the first slot that
 * isn't one, with its character's place from 1 (a `${` with no `}`, or a name that isn't an
 * identifier)
 */
export function textSlots(text: string): { names: string[] } | TextSlotProblem {
  const names = new Set<string>();
  for (let i = 0; i < text.length; i++) {
    if (text.startsWith('$${', i)) {
      i += 2;
      continue;
    }
    if (!text.startsWith('${', i)) continue;
    const close = text.indexOf('}', i + 2);
    const position = () => [...text.slice(0, i)].length + 1;
    if (close < 0) return { error: 'slotUnclosed', position: position() };
    const name = text.slice(i + 2, close);
    if (!identifier.test(name)) return { error: 'slotName', position: position() };
    names.add(name);
    i = close;
  }
  return { names: [...names] };
}
