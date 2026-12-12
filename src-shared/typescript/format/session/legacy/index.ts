/**
 * FROZEN. IT MUST KEEP READING WHAT 1.5.4 WROTE.
 *
 * Reader for the legacy session (`bits-sheets-storage`, docs/en/architecture/formats/SESSION_V1.md):
 * superjson written by zustand `persist` in 1.5.4 and in the unreleased feature/calculator builds
 * (D10). 2.0 reads it once, converts it to session v2 and never writes it.
 *
 * Two steps:
 * 1. `readLegacySession`: the stored string → plain data. It uses its own SuperJSON instance with
 *    the legacy custom type names (`bitssheet`, `scrollmap`, `bitint`, `calculatorsheet`,
 *    `signmap`), which deserialize into plain objects instead of the app's classes. The checks are
 *    the ones the pre-2.0 `fromJSON` methods made.
 * 2. `legacySessionToV2`: plain data → a v1 document plus view state, read through the session
 *    v2 reader, so the document goes through the document v1 → v2 upgrade.
 *
 * Must not import app code. Don't change what it accepts.
 */
import SuperJSON from 'superjson';
import { ParseSessionResult, parseSession, SessionReadError } from '../parse';
import { SessionV2Json, SESSION_FORMAT, SESSION_V2_VERSION, SheetViewV2 } from '../schema';

/** The legacy storage key (a localStorage key, or a property of VS Code's `getState()` object) */
export const LEGACY_SESSION_KEY = 'bits-sheets-storage';

/** zustand `persist`'s version of the legacy session */
const LEGACY_PERSIST_VERSION = 1;

export interface LegacyScrollMap {
  blocks: Map<string, number | null>;
  vertical: number | null;
}

export interface LegacyNumberSheet {
  kind: 'number';
  id: string;
  displayName: string;
  int: bigint;
  intResolution: number;
  focusedBlock: [unknown, unknown, unknown];
  signMap?: Map<string, boolean>;
  scrollMap?: LegacyScrollMap;
  numberDefinitions?: unknown[];
  converters?: string[] | null;
  flagOptions?: unknown[];
}

export interface LegacyCalculatorSheet {
  kind: 'calculator';
  id: string;
  displayName: string;
  zoom: number;
  pan: { x: number; y: number };
  /** As stored; number node `data.int` is `{value, resolution}`, `data.signMap` a Map */
  nodes: unknown[];
}

export type LegacySheet = LegacyNumberSheet | LegacyCalculatorSheet;

export interface LegacySession {
  sheets: LegacySheet[];
  activeSheetKey: string | null;
  documentFile: { name: string; path?: string } | null;
  isUnsaved: boolean;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function invalid(what: string): never {
  throw new Error(`Invalid legacy session: ${what}`);
}

const legacy = new SuperJSON();

legacy.registerCustom<{ value: string; resolution: number }, string>(
  {
    isApplicable: (_v): _v is { value: string; resolution: number } => false,
    deserialize: json => {
      const data = JSON.parse(json) as unknown;
      if (
        !isObject(data) ||
        typeof data.value !== 'string' ||
        typeof data.resolution !== 'number'
      ) {
        invalid('bitint');
      }
      return { value: data.value, resolution: data.resolution };
    },
    serialize: () => invalid('the legacy reader does not write'),
  },
  'bitint'
);

legacy.registerCustom<Map<string, boolean>, string>(
  {
    isApplicable: (_v): _v is Map<string, boolean> => false,
    deserialize: json => {
      const data = legacy.parse<unknown>(json);
      if (!(data instanceof Map)) invalid('signmap');
      return data as Map<string, boolean>;
    },
    serialize: () => invalid('the legacy reader does not write'),
  },
  'signmap'
);

legacy.registerCustom<LegacyScrollMap, string>(
  {
    isApplicable: (_v): _v is LegacyScrollMap => false,
    deserialize: json => {
      const data = legacy.parse<unknown>(json);
      if (!isObject(data) || !(data.blocks instanceof Map)) invalid('scrollmap');
      const vertical = typeof data.vertical === 'number' ? data.vertical : null;
      return { blocks: data.blocks as Map<string, number | null>, vertical };
    },
    serialize: () => invalid('the legacy reader does not write'),
  },
  'scrollmap'
);

legacy.registerCustom<LegacyNumberSheet, string>(
  {
    isApplicable: (_v): _v is LegacyNumberSheet => false,
    deserialize: json => {
      const data = legacy.parse<unknown>(json);
      if (
        !isObject(data) ||
        typeof data.id !== 'string' ||
        typeof data.displayName !== 'string' ||
        typeof data.int !== 'bigint' ||
        typeof data.intResolution !== 'number' ||
        !Array.isArray(data.focusedBlock) ||
        data.focusedBlock.length !== 3
      ) {
        invalid('bitssheet');
      }
      return {
        kind: 'number',
        id: data.id,
        displayName: data.displayName,
        int: data.int,
        intResolution: data.intResolution,
        focusedBlock: data.focusedBlock as [unknown, unknown, unknown],
        signMap: data.signMap instanceof Map ? (data.signMap as Map<string, boolean>) : undefined,
        scrollMap: isObject(data.scrollMap)
          ? (data.scrollMap as unknown as LegacyScrollMap)
          : undefined,
        numberDefinitions: Array.isArray(data.numberDefinitions)
          ? data.numberDefinitions
          : undefined,
        converters: Array.isArray(data.converters) ? (data.converters as string[]) : undefined,
        flagOptions: Array.isArray(data.flagOptions) ? data.flagOptions : undefined,
      };
    },
    serialize: () => invalid('the legacy reader does not write'),
  },
  'bitssheet'
);

legacy.registerCustom<LegacyCalculatorSheet, string>(
  {
    isApplicable: (_v): _v is LegacyCalculatorSheet => false,
    deserialize: json => {
      const data = legacy.parse<unknown>(json);
      if (
        !isObject(data) ||
        typeof data.id !== 'string' ||
        typeof data.displayName !== 'string' ||
        typeof data.zoom !== 'number' ||
        !isObject(data.pan) ||
        typeof data.pan.x !== 'number' ||
        typeof data.pan.y !== 'number' ||
        !Array.isArray(data.nodes)
      ) {
        invalid('calculatorsheet');
      }
      return {
        kind: 'calculator',
        id: data.id,
        displayName: data.displayName,
        zoom: data.zoom,
        pan: { x: data.pan.x, y: data.pan.y },
        nodes: data.nodes,
      };
    },
    serialize: () => invalid('the legacy reader does not write'),
  },
  'calculatorsheet'
);

function isLegacySheet(value: unknown): value is LegacySheet {
  return isObject(value) && (value.kind === 'number' || value.kind === 'calculator');
}

/** The stored legacy string → plain data. Throws when it can't be read. */
export function readLegacySession(raw: string): LegacySession {
  const persisted = legacy.parse<unknown>(raw);

  if (!isObject(persisted) || persisted.version !== LEGACY_PERSIST_VERSION) {
    invalid('not a version 1 session');
  }

  const { state } = persisted;

  if (!isObject(state) || !(state.sheets instanceof Map)) {
    invalid('no sheets');
  }

  const sheets = Array.from((state.sheets as Map<unknown, unknown>).values());

  if (!sheets.every(isLegacySheet)) {
    invalid('a sheet of an unknown kind');
  }

  const file = state.documentFile;

  return {
    sheets,
    activeSheetKey: typeof state.activeSheetKey === 'string' ? state.activeSheetKey : null,
    documentFile:
      isObject(file) && typeof file.name === 'string'
        ? { name: file.name, ...(typeof file.path === 'string' ? { path: file.path } : {}) }
        : null,
    isUnsaved: state.isUnsaved === true,
  };
}

const BLOCK_TYPES: readonly unknown[] = ['integer', 'float', 'color32'];

function sheetView(sheet: LegacyNumberSheet): SheetViewV2 {
  const [type, bits, index] = sheet.focusedBlock;
  const focused =
    BLOCK_TYPES.includes(type) && Number.isInteger(bits) && Number.isInteger(index)
      ? {
          type: type as 'integer' | 'float' | 'color32',
          bits: bits as number,
          index: index as number,
        }
      : null;

  return {
    focusedBlock: focused,
    scroll: {
      blocks: Object.fromEntries(sheet.scrollMap?.blocks ?? []),
      vertical: sheet.scrollMap?.vertical ?? null,
    },
    flags: (sheet.flagOptions ?? []).filter((flag): flag is string => typeof flag === 'string'),
  };
}

/** A calculator node as a v1 document node: `data.int` as `{value, resolution}`, signs as a record */
function documentNode(node: unknown): unknown {
  if (!isObject(node) || !isObject(node.data)) return node;
  const { signMap } = node.data;
  return {
    ...node,
    data: {
      ...node.data,
      ...(signMap instanceof Map ? { signMap: Object.fromEntries(signMap) } : {}),
    },
  };
}

function documentSheet(sheet: LegacySheet): unknown {
  if (sheet.kind === 'number') {
    return {
      id: sheet.id,
      displayName: sheet.displayName,
      type: 'number',
      int: sheet.int.toString(),
      intResolution: sheet.intResolution,
      signMap: Object.fromEntries(sheet.signMap ?? []),
      numberDefinitions: sheet.numberDefinitions ?? [],
      ...(Array.isArray(sheet.converters) ? { converters: sheet.converters } : {}),
    };
  }

  return {
    id: sheet.id,
    displayName: sheet.displayName,
    type: 'calculator',
    zoom: sheet.zoom,
    pan: sheet.pan,
    nodes: sheet.nodes.map(documentNode),
  };
}

/** Plain legacy data → session v2 (the document upgraded from v1, the view state rules applied) */
export function legacySessionToV2(session: LegacySession): ParseSessionResult {
  const json: SessionV2Json = {
    format: SESSION_FORMAT,
    version: SESSION_V2_VERSION,
    document: { tool: 'words', version: 1, sheets: session.sheets.map(documentSheet) },
    view: {
      activeSheetId: session.activeSheetKey,
      file: session.documentFile,
      isUnsaved: session.isUnsaved,
      sheets: Object.fromEntries(
        session.sheets.flatMap(sheet =>
          sheet.kind === 'number' ? [[sheet.id, sheetView(sheet)]] : []
        )
      ),
    },
  };

  return parseSession(json);
}

export type LegacySessionReadError = { code: 'invalidLegacy'; reason: string } | SessionReadError;

export type ParseLegacySessionResult =
  | Extract<ParseSessionResult, { success: true }>
  | { success: false; error: LegacySessionReadError };

/** Read the stored legacy string into session v2 */
export function parseLegacySession(raw: string): ParseLegacySessionResult {
  let session: LegacySession;

  try {
    session = readLegacySession(raw);
  } catch (e) {
    return {
      success: false,
      error: { code: 'invalidLegacy', reason: e instanceof Error ? e.message : String(e) },
    };
  }

  return legacySessionToV2(session);
}
