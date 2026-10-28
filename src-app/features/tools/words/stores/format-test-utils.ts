/**
 * Test-only helpers for the format golden tests (sheets-store.*.test.ts,
 * domain/fs/words-document.test.ts): plain, structurally comparable views of sheets and of the
 * domain stores. Duck-typed, so they also work on instances from an isolated module registry.
 * Not imported by the app.
 */
import { tryLoadDocumentData } from '@shared/domain/fs/document-loader';
import { DocumentV2, NodeV2, SheetV2 } from '@shared/format/document';
import { SheetViewV2 } from '@shared/format/session';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { FlagOptions } from '@shared/tools/words/domain/blocks';
import { readFixture } from '@shared/format/test-utils';
import type { useBitsStore } from './bits-store';
import type { useCalculatorStore } from './calculator-store';
import type { useDocumentStore } from './document-store';
import type { useViewStateStore } from './view-state-store';

/**
 * Number node data as plain values ({value: bigint, resolution}, signMap as a record): the shape
 * the calculator store held before R5a, so expectations written for it still apply
 */
export function plainNode(node: NodeV2): unknown {
  if (node.type === 'number' && 'int' in node && node.refId === null) {
    const { int, intResolution, signMap, ...rest } = node as Extract<
      CalculatorNode,
      { refId: null }
    >;
    return { ...rest, data: { int: { value: int, resolution: intResolution }, signMap } };
  }
  return { ...node };
}

/** The fields a document stores, for either sheet type */
export function documentSheet(sheet: SheetV2): unknown {
  if (sheet.type === 'number') {
    return {
      type: sheet.type,
      id: sheet.id,
      displayName: sheet.displayName,
      int: sheet.int,
      intResolution: sheet.intResolution,
      signMap: { ...sheet.signMap },
      numberDefinitions: sheet.numberDefinitions.map(d => ({ ...d })),
      converters: sheet.converters,
    };
  }
  return {
    type: sheet.type,
    id: sheet.id,
    displayName: sheet.displayName,
    zoom: sheet.zoom,
    pan: { ...sheet.pan },
    nodes: sheet.nodes.map(plainNode),
    edges: sheet.edges,
  };
}

const FLAGS: readonly string[] = Object.values(FlagOptions);

/**
 * Everything a session stores for a sheet: the document fields plus the view state (focus as a
 * `[type, bits, index]` tuple, scroll and flags, as the bits store holds them)
 */
export function sessionSheet(sheet: SheetV2, view: SheetViewV2 | undefined): unknown {
  if (sheet.type === 'number') {
    const focus = view?.focusedBlock;
    return {
      ...(documentSheet(sheet) as object),
      focusedBlock: focus ? [focus.type, focus.bits, focus.index] : [null, null, null],
      scrollMap: {
        blocks: { ...view?.scroll.blocks },
        vertical: view?.scroll.vertical ?? null,
      },
      flagOptions: (view?.flags ?? []).filter(flag => FLAGS.includes(flag)),
    };
  }
  return documentSheet(sheet);
}

/** The document and view-state stores (of one module registry) */
export interface DocumentStores {
  useDocumentStore: typeof useDocumentStore;
  useViewStateStore: typeof useViewStateStore;
}

/** The open document and its view state, as the sheets store held them before R5a */
export function sheetsState(
  stores: DocumentStores,
  view: (sheet: SheetV2, sheetView: SheetViewV2 | undefined) => unknown
) {
  const { sheets, sheetOrder } = stores.useDocumentStore.getState();
  const state = stores.useViewStateStore.getState();
  return {
    sheets: sheetOrder.map(id => view(sheets[id], state.sheets[id])),
    activeSheetKey: state.activeSheetId,
    documentFile: state.file ?? undefined,
    isUnsaved: state.isUnsaved,
  };
}

/**
 * What the bits view shows: its sheet id from the bits store, the sheet from the document store
 * and its focus, flags and vertical scroll from the view-state store (the shape the bits store
 * held before R5b)
 */
export function bitsState(
  store: typeof useBitsStore,
  documentStore: typeof useDocumentStore,
  viewStateStore: typeof useViewStateStore
) {
  const { sheetId } = store.getState();
  const sheet = documentStore.getState().sheets[sheetId];
  const number = sheet?.type === 'number' ? sheet : null;
  const view = viewStateStore.getState().sheets[sheetId];
  const focused = view?.focusedBlock ?? null;
  return {
    sheetId,
    int: { value: number?.int ?? 0n, resolution: number?.intResolution ?? 64 },
    intResolution: number?.intResolution ?? 64,
    focusedBlock: focused ? [focused.type, focused.bits, focused.index] : [null, null, null],
    signMap: { ...number?.signMap },
    numberDefinitions: (number?.numberDefinitions ?? []).map(d => ({ ...d })),
    converters: number?.converters,
    flagOptions: (view?.flags ?? []).filter(flag => FLAGS.includes(flag)),
    scrollVertical: view?.scroll.vertical ?? null,
  };
}

/** The shown calculator sheet (from the document store), as the calculator store held it */
export function calculatorState(
  stores: DocumentStores & { useCalculatorStore: typeof useCalculatorStore }
) {
  const { sheetId } = stores.useCalculatorStore.getState();
  const { sheets } = stores.useDocumentStore.getState();
  const sheet = sheetId ? sheets[sheetId] : undefined;
  const calculator = sheet?.type === 'calculator' ? sheet : null;
  const refIds = new Set(
    (calculator?.nodes ?? []).flatMap(node =>
      node.type === 'number' && typeof node.refId === 'string' ? [node.refId] : []
    )
  );
  return {
    sheetId,
    zoom: calculator?.zoom ?? 1,
    pan: calculator?.pan ?? { x: 0, y: 0 },
    nodes: (calculator?.nodes ?? []).map(plainNode),
    edges: calculator?.edges ?? [],
    // The number sheets its Number Links read (bitsSheetReferences before R5a)
    bitsSheetReferences: Object.fromEntries(
      [...refIds].flatMap(id => {
        const ref = sheets[id];
        return ref?.type === 'number'
          ? [
              [
                id,
                {
                  id: ref.id,
                  displayName: ref.displayName,
                  int: { value: ref.int, resolution: ref.intResolution },
                  signMap: { ...ref.signMap },
                },
              ],
            ]
          : [];
      })
    ),
  };
}

/** Parse a document (file text) the way Open does; throws when it doesn't load */
export function parseDocument(text: string): DocumentV2 {
  const result = tryLoadDocumentData({ data: text, showErrorSnack: false });
  if (!result.success) {
    throw new Error(`document did not load: ${String(result.error)}`);
  }
  return result.data;
}

export function parseFixture(name: string): DocumentV2 {
  return parseDocument(readFixture(name));
}

/** Number-only document fixtures that load */
export const NUMBER_DOCUMENT_FIXTURES = [
  '1.5.4/document.words.bineye',
  'extension-template/document.words.bineye',
  'edge-cases/empty-sheets.words.bineye',
  'edge-cases/int-number.words.bineye',
  'edge-cases/int-decimal-string.words.bineye',
  'edge-cases/int-zero-hex.words.bineye',
  'edge-cases/int-negative.words.bineye',
  'edge-cases/int-wider-than-resolution.words.bineye',
  'edge-cases/missing-signmap-converters.words.bineye',
  'edge-cases/number-definitions-missing-rows.words.bineye',
  'edge-cases/resolution-1024.words.bineye',
  'edge-cases/converters-unknown.words.bineye',
];

/** Document fixtures with a calculator sheet that load */
export const CALCULATOR_DOCUMENT_FIXTURES = [
  'feature-calculator/document.words.bineye',
  'edge-cases/unknown-node-type.words.bineye',
  'edge-cases/v2-unknown-node-type.words.bineye',
];

/** The expected v2 fixture (`__fixtures__/v2/…`) of a fixture */
export function v2FixtureName(name: string): string {
  return `v2/${name}`;
}
