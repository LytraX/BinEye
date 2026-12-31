/**
 * The rules of a name a person gives to a node, a chain's port or a sheet. They are the page's,
 * for a name that's typed: a document that breaks them opens and is saved as it is.
 */

/** The longest name, in characters (an emoji or a letter with its accent in one code point is one) */
export const NAME_MAX = 64;

/** A name as it's kept: without spaces around it, its letters composed (NFC) */
export function cleanName(text: string): string {
  return text.trim().normalize('NFC');
}

/** What's wrong with a cleaned name by itself; an empty one is the caller's matter */
export function nameProblem(name: string): 'nameLong' | 'nameControl' | null {
  if (/[\p{Cc}\u2028\u2029]/u.test(name)) return 'nameControl';
  return [...name].length > NAME_MAX ? 'nameLong' : null;
}

/** Whether two names are one: the same letters, however each system composed them */
export function sameName(a: string, b: string): boolean {
  return cleanName(a) === cleanName(b);
}

export function nameTaken(name: string, names: readonly string[]): boolean {
  return names.some(other => sameName(other, name));
}

/** Why a cleaned name can't be given, as the key of its sentence and its values */
export interface NameRefusal {
  key: `ui.names.${'nameLong' | 'nameControl' | 'secretName' | 'secretTaken' | 'nodeTaken' | 'inputTaken' | 'outputTaken'}`;
  values: { max?: number; name?: string };
}

/** Why a cleaned name can't be given, or null; `taken` is what the names in use are of */
export function nameRefusalOf(
  name: string,
  inUse: readonly string[],
  taken: 'nodeTaken' | 'inputTaken' | 'outputTaken'
): NameRefusal | null {
  const problem = nameProblem(name);
  if (problem) return { key: `ui.names.${problem}`, values: { max: NAME_MAX } };
  return nameTaken(name, inUse) ? { key: `ui.names.${taken}`, values: { name } } : null;
}

/** The names some nodes have: one set for all of them, but `except`'s; a blank one is none */
export function namesOf<T extends { id: string }>(
  nodes: readonly T[],
  nameOf: (node: T) => string | undefined,
  except?: string
): string[] {
  return nodes.flatMap(node => {
    const name = node.id === except ? undefined : nameOf(node);
    return name && cleanName(name) ? [name] : [];
  });
}

/** The name, or "Name 2", "Name 3", … when it's taken; cut to leave room for the number */
export function numberedName(name: string, taken: Iterable<string>): string {
  const names = new Set([...taken].map(cleanName));
  if (!names.has(cleanName(name))) return name;
  for (let k = 2; ; k++) {
    const suffix = ` ${k}`;
    const numbered =
      [...name]
        .slice(0, NAME_MAX - suffix.length)
        .join('')
        .trimEnd() + suffix;
    if (!names.has(cleanName(numbered))) return numbered;
  }
}
