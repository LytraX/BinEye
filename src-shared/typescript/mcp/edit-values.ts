/** What an edit gives, read as the type it needs, and why an edit can't be made */

/** Why one edit can't be made: its sentence, said to the agent with the edit's place */
export class EditFailure extends Error {
  constructor(
    readonly key: string,
    readonly values: Record<string, unknown> = {}
  ) {
    super(key);
  }
}

export const fail = (key: string, values: Record<string, unknown> = {}): never => {
  throw new EditFailure(key, values);
};

export const text = (value: unknown, name: string): string =>
  typeof value === 'string' ? value : fail('mcp.edits.needsText', { name });

export const number = (value: unknown, name: string): number =>
  typeof value === 'number' && Number.isFinite(value)
    ? value
    : fail('mcp.edits.needsNumber', { name });
