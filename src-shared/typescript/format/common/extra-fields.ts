/** The fields of a document's object this build doesn't know, by their names */
export type ExtraFields = Record<string, unknown>;

/** The fields of a document's object this build doesn't know, to be written back as they were */
export function extraOf(
  value: Record<string, unknown>,
  known: readonly string[]
): ExtraFields | undefined {
  const extra: ExtraFields = {};
  for (const [k, v] of Object.entries(value)) if (!known.includes(k)) extra[k] = v;
  return Object.keys(extra).length ? extra : undefined;
}
