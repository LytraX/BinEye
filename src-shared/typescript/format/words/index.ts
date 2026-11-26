/**
 * The document codec: every supported document version in, document format v2 out.
 * Spec: docs/en/architecture/formats/DOCUMENT_V2.md.
 */
export { CURRENT_DOCUMENT_VERSION, detectDocumentVersion, parseDocument } from './parse';
export type { DocumentReadError, ParseDocumentResult } from './parse';
export { serializeDocument, toDocumentJson } from './serialize';
export { upgradeV1ToV2 } from './upgrade-v1';
export { createEmptyDocument, createNumberSheet, FIRST_NUMBER_SHEET_NAME } from './new-document';
export { intToHex, maskInt, readInt } from '../common/int-value';
export {
  BIT_RANGE_MAX_END,
  COMPOSER_DEFAULT_WORD_BITS,
  COMPOSER_DEFAULT_WORD_COUNT,
  COMPOSER_MAX_BITS,
  COMPOSER_WORD_BITS,
  COMPOSER_WORD_COUNTS,
  DOCUMENT_V2_VERSION,
  FLOAT_FORMAT_NAMES,
  FLOAT_ROUNDINGS,
  hasUnknownKind,
  isKnownNode,
  isOpaqueNode,
  KNOWN_NODE_TYPES,
  LED_COLORS,
  NODE_SUBTYPES,
  normalizeNumberDefinitions,
  OPERATION_FLAGS,
} from './schema';
export type {
  BitRange,
  CalculatorSheetV2,
  ComposerNodeV2,
  ConverterNodeV2,
  DocumentV2,
  DocumentV2Json,
  Edge,
  KnownNodeV2,
  LedColor,
  MonitorNodeV2,
  NodeV2,
  NumberDefinition,
  NumberNodeV2,
  NumberSheetV2,
  OpaqueNodeV2,
  OperationFlag,
  PortRef,
  Resolution,
  Selection,
  SelectorNodeV2,
  SheetV2,
  StoredFloatFormat,
  StoredFloatRounding,
} from './schema';
