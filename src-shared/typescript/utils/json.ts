type JsonValidationResponse<T> = { valid: true; data: T } | { valid: false };

export function isValidJson<T = unknown>(jsonString: string): JsonValidationResponse<T> {
  try {
    const data = JSON.parse(jsonString);
    return { valid: true, data: data as T };
  } catch {
    return { valid: false };
  }
}

const JSON_TOKEN = /"(?:[^"\\]|\\.)*"|[{}[\]:]/g;

/**
 * The first name that a JSON object's text has twice at its top, or null: `JSON.parse` keeps the
 * last value of a name and says nothing of the others
 */
export function repeatedName(text: string): string | null {
  const names = new Set<string>();
  let depth = 0;
  let last = '';
  for (const [token] of text.matchAll(JSON_TOKEN)) {
    if (token === '{' || token === '[') depth++;
    else if (token === '}' || token === ']') depth--;
    else if (token === ':' && depth === 1 && last.startsWith('"')) {
      const name = JSON.parse(last) as string;
      if (names.has(name)) return name;
      names.add(name);
    }
    last = token;
  }
  return null;
}
