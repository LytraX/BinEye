/**
 * The JSON Schemas of the tools' arguments and results (2020-12, the protocol's default), as far as
 * our tools use them, and the check of a call's arguments against one: a sentence for the first
 * thing that doesn't fit
 */
import { say } from '../headless/texts';

export interface JsonSchema {
  type?: 'object' | 'string' | 'integer' | 'number' | 'boolean' | 'array';
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: readonly string[];
  additionalProperties?: boolean | JsonSchema;
  items?: JsonSchema;
  enum?: readonly (string | number)[];
  minimum?: number;
  maximum?: number;
  default?: unknown;
  /** Any of these, for a value that may be given in several forms */
  anyOf?: readonly JsonSchema[];
}

const typeOf = (value: unknown): string =>
  Array.isArray(value)
    ? 'array'
    : value === null
      ? 'null'
      : typeof value === 'number' && Number.isInteger(value)
        ? 'integer'
        : typeof value;

function fits(schema: JsonSchema, value: unknown): boolean {
  return problemIn(schema, value, '') === null;
}

/** What is wrong with a value, in a sentence; null when it fits. `at` names it */
function problemIn(schema: JsonSchema, value: unknown, at: string): string | null {
  if (schema.anyOf) {
    if (schema.anyOf.some(one => fits(one, value))) return null;
    return say('mcp.arguments.form', { name: at });
  }
  const type = typeOf(value);
  if (schema.type && !(schema.type === type || (schema.type === 'number' && type === 'integer')))
    return say('mcp.arguments.type', { name: at, type: say(`mcp.arguments.types.${schema.type}`) });
  if (schema.enum && !schema.enum.includes(value as string))
    return say('mcp.arguments.choice', { name: at, choices: schema.enum.join(', ') });
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum)
      return say('mcp.arguments.least', { name: at, least: schema.minimum });
    if (schema.maximum !== undefined && value > schema.maximum)
      return say('mcp.arguments.most', { name: at, most: schema.maximum });
  }
  if (Array.isArray(value) && schema.items) {
    for (let i = 0; i < value.length; i++) {
      const problem = problemIn(schema.items, value[i], `${at}[${i}]`);
      if (problem) return problem;
    }
  }
  if (type !== 'object') return null;
  const object = value as Record<string, unknown>;
  const named = (key: string) => (at ? `${at}.${key}` : key);
  for (const key of schema.required ?? [])
    if (object[key] === undefined) return say('mcp.arguments.missing', { name: named(key) });
  for (const [key, one] of Object.entries(object)) {
    const own = schema.properties?.[key];
    if (own) {
      const problem = problemIn(own, one, named(key));
      if (problem) return problem;
      continue;
    }
    if (schema.additionalProperties === false)
      return say('mcp.arguments.unknown', {
        name: named(key),
        known: Object.keys(schema.properties ?? {}).join(', '),
      });
    if (typeof schema.additionalProperties === 'object') {
      const problem = problemIn(schema.additionalProperties, one, named(key));
      if (problem) return problem;
    }
  }
  return null;
}

/** The first thing in a call's arguments that its tool's schema doesn't take, in a sentence */
export function argumentProblem(schema: JsonSchema, value: unknown): string | null {
  return problemIn(schema, value, '');
}
