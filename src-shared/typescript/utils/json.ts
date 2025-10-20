type JsonValidationResponse<T> = { valid: true; data: T } | { valid: false };

export function isValidJson<T = unknown>(jsonString: string): JsonValidationResponse<T> {
  try {
    const data = JSON.parse(jsonString);
    return { valid: true, data: data as T };
  } catch {
    return { valid: false };
  }
}
