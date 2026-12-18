/**
 * The Model Context Protocol's words, as its two generations define them: the current revision,
 * where each request carries its version (2026-07-28), and the older ones that begin with
 * `initialize` (2025-11-25 and before). docs/en/architecture/MCP.md says which rules we follow.
 */

/** The revision whose requests each say which one they are */
export const MODERN_VERSION = '2026-07-28';

/** The revisions an `initialize` may agree on, the latest first */
export const LEGACY_VERSIONS = ['2025-11-25', '2025-06-18'] as const;

export const SUPPORTED_VERSIONS = [MODERN_VERSION, ...LEGACY_VERSIONS];

/** The prefix of the protocol's own keys in `_meta` */
export const META = 'io.modelcontextprotocol/';

export const ERRORS = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  /** 2026-07-28: a request's version isn't one the server speaks */
  unsupportedVersion: -32022,
} as const;

/** A request's id: the protocol allows a string or an integer, never null */
export type RequestId = string | number;

export type JsonObject = Record<string, unknown>;

export const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const isRequestId = (value: unknown): value is RequestId =>
  typeof value === 'string' || (typeof value === 'number' && Number.isInteger(value));

/** One message as a line: JSON never has a line break outside a string, and none is added */
export const line = (message: JsonObject): string => JSON.stringify(message);

export function answer(id: RequestId, result: JsonObject): JsonObject {
  return { jsonrpc: '2.0', id, result };
}

export function failure(
  id: RequestId | null,
  code: number,
  message: string,
  data?: unknown
): JsonObject {
  return {
    jsonrpc: '2.0',
    id,
    error: { code, message, ...(data === undefined ? {} : { data }) },
  };
}
