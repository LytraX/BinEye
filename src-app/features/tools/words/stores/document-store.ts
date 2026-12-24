/**
 * The document store: the one source of truth for the open document. Its state is the v2
 * document data exactly as the codec returns it (plain data, `bigint` integers, no classes),
 * keyed by sheet id. Views read it by sheet id; every edit goes through its actions, which are
 * thin wrappers around the pure functions in `./document/`. Actions never touch storage or VS
 * Code: session saving, VS Code sync and the unsaved flag are subscribers (`./persistence.ts`).
 * Spec: docs/en/architecture/STATE_MANAGEMENT.md.
 */
import { create } from 'zustand';
import type { EdgeSockets } from '@shared/domain/edges';
import type { JunctionDirections } from '@shared/format/common/junction';
import { immer } from 'zustand/middleware/immer';
import { castDraft } from 'immer';
import { nanoid } from 'nanoid';
import {
  CalculatorSheetV2,
  DocumentV2,
  NodeV2,
  NumberDefinition,
  LedColor,
  NumberSheetV2,
  OperationFlag,
  PortRef,
  Resolution,
  StoredFloatFormat,
  StoredFloatRounding,
  Selection,
  SheetV2,
} from '@shared/format/words';
import type { SheetFrame } from '@shared/format/common/frames';
import type { Point } from '@shared/domain/geometry';
import { SheetId } from '@shared/tools/words/domain/sheet';
import { ColorRGBAByteIndexBE, RGB, RGBA } from '@shared/domain/colors';
import * as sheetsModel from '@shared/tools/words/edit/sheets';
import { DocumentData } from '@shared/tools/words/edit/sheets';
import * as numberModel from '@shared/tools/words/edit/number-sheet';
import { SignMapRecord, WordOperation } from '@shared/tools/words/edit/number-sheet';
import * as calculatorModel from '@shared/tools/words/edit/calculator-sheet';
import { NewWire, NumberValue } from '@shared/tools/words/edit/calculator-sheet';
import type { BitRangeBits } from '@shared/tools/words/node-types/selector-bit-range/ranges';
import type { ComposerWords } from '@shared/tools/words/node-types/composer-integer-words/words';

export type { DocumentData };

interface DocumentActions {
  /** Replace the whole document */
  load: (document: DocumentV2) => void;
  reset: () => void;
  getDocument: () => DocumentV2;

  // Sheets
  addSheet: (sheet: SheetV2) => void;
  removeSheet: (id: SheetId) => void;
  renameSheet: (id: SheetId, displayName: string) => void;
  moveSheet: (id: SheetId, index: number) => void;

  // Number sheets
  setNumberValue: (id: SheetId, int: bigint) => void;
  /** Write only the value's low `width` bits, keeping the rest and the resolution */
  setNumberLowBits: (id: SheetId, int: bigint, width: number) => void;
  setNumberResolution: (id: SheetId, resolution: Resolution) => void;
  setNumberSigns: (id: SheetId, signMap: SignMapRecord) => void;
  setNumberDefinitions: (id: SheetId, definitions: readonly NumberDefinition[]) => void;
  setNumberDefinitionVisible: (
    id: SheetId,
    type: NumberDefinition['type'],
    bits: number,
    visible: boolean
  ) => void;
  setNumberFormats: (id: SheetId, converters: readonly string[] | undefined) => void;
  /** Set word `(bits, index)` (masked to `bits`) */
  setNumberWord: (id: SheetId, bits: number, index: number, word: bigint) => void;
  toggleNumberBit: (id: SheetId, bits: number, index: number, bit: number) => void;
  applyNumberWordOperation: (
    id: SheetId,
    bits: number,
    index: number,
    operation: WordOperation
  ) => void;
  setNumberColorPart: (
    id: SheetId,
    index: number,
    part: ColorRGBAByteIndexBE,
    byte: number
  ) => void;
  setNumberColor: (id: SheetId, index: number, rgba: RGB | RGBA, withAlpha: boolean) => void;
  toggleNumberSign: (id: SheetId, bits: number, index: number) => void;

  // Calculator sheets
  addNode: (sheetId: SheetId, node: NodeV2) => void;
  /** Add a node and its wire to a node of the sheet, in one change */
  addWiredNode: (sheetId: SheetId, node: NodeV2, wire: NewWire) => void;
  moveNode: (sheetId: SheetId, nodeId: string, x: number, y: number) => void;
  moveNodes: (sheetId: SheetId, moves: readonly calculatorModel.NodePlace[]) => void;
  /** Change the sheet's frames, and move nodes with them, in one change */
  changeFrames: (
    sheetId: SheetId,
    change: (frames: readonly SheetFrame[]) => readonly SheetFrame[],
    moves?: readonly calculatorModel.NodePlace[]
  ) => void;
  /** Remove a node and its edges; a Reroute's wires carry on without it */
  removeNode: (sheetId: SheetId, nodeId: string) => void;
  removeNodes: (sheetId: SheetId, ids: readonly string[]) => void;
  /** Run the wire into `to` through a new Reroute */
  splitEdge: (sheetId: SheetId, to: PortRef, reroute: NodeV2) => void;
  setRerouteDirections: (
    sheetId: SheetId,
    nodeId: string,
    directions: Partial<JunctionDirections>
  ) => void;
  turnReroutes: (sheetId: SheetId, ids: readonly string[]) => void;
  connect: (sheetId: SheetId, from: PortRef, to: PortRef, sockets?: EdgeSockets) => void;
  disconnectReceiver: (sheetId: SheetId, to: PortRef) => void;
  disconnectPort: (sheetId: SheetId, port: PortRef) => void;
  setInputCount: (sheetId: SheetId, nodeId: string, inputCount: number) => void;
  /** Set an operation's displayed flags; dropped flags lose their edges */
  setOperationFlags: (sheetId: SheetId, nodeId: string, flags: readonly OperationFlag[]) => void;
  /** Set an operation's "Wrap at input width" switch; turning it off drops its flags and edges */
  setOperationWrap: (sheetId: SheetId, nodeId: string, wrap: boolean) => void;
  /** Set an operation's shift / rotate / bit-test amount (the body's amount control) */
  setOperationAmount: (sheetId: SheetId, nodeId: string, amount: number) => void;
  /** Set a width operation's target width (the body's target-width control) */
  setOperationTargetBits: (sheetId: SheetId, nodeId: string, targetBits: Resolution) => void;
  /** Set a float operation's format; `null` is Auto (the body's format control) */
  setOperationFormat: (sheetId: SheetId, nodeId: string, format: StoredFloatFormat | null) => void;
  /** Set a rounding float operation's mode (the body's rounding row) */
  setOperationRounding: (sheetId: SheetId, nodeId: string, rounding: StoredFloatRounding) => void;
  /** Set `FCVT`'s target format (the body's "To" picker) */
  setOperationTargetFormat: (
    sheetId: SheetId,
    nodeId: string,
    targetFormat: StoredFloatFormat
  ) => void;
  /** Set `FTOI`'s "Unsigned result" */
  setOperationUnsigned: (sheetId: SheetId, nodeId: string, unsigned: boolean) => void;
  toggleSelection: (sheetId: SheetId, nodeId: string, selection: Selection) => void;
  /** Add a range (with a new id) to a Bit Range selector, after its last range */
  addBitRange: (sheetId: SheetId, nodeId: string) => void;
  setBitRange: (
    sheetId: SheetId,
    nodeId: string,
    rangeId: string,
    edit: Partial<BitRangeBits>
  ) => void;
  /** Remove a Bit Range selector's range and its edges */
  removeBitRange: (sheetId: SheetId, nodeId: string, rangeId: string) => void;
  /** Set an Integer Words Composer's word size and/or count; dropped inputs lose their edges */
  setComposerWords: (sheetId: SheetId, nodeId: string, change: Partial<ComposerWords>) => void;
  setNumberNodeValue: (sheetId: SheetId, nodeId: string, value: Partial<NumberValue>) => void;
  linkNumberNode: (sheetId: SheetId, nodeId: string, refId: SheetId) => void;
  unlinkNumberNode: (sheetId: SheetId, nodeId: string, value: NumberValue) => void;
  /** Set a node's name; none takes it away */
  setNodeName: (sheetId: SheetId, nodeId: string, name: string | undefined) => void;
  setNumberNodeFormats: (sheetId: SheetId, nodeId: string, converters: readonly string[]) => void;
  setMonitorFormats: (sheetId: SheetId, nodeId: string, converters: readonly string[]) => void;
  setMonitorSigned: (sheetId: SheetId, nodeId: string, signed: boolean) => void;
  /** Set an LED monitor's colour; green drops the field */
  setLedMonitorColor: (sheetId: SheetId, nodeId: string, color: LedColor) => void;
  /** Turn a Switch on or off */
  setSwitchNodeOn: (sheetId: SheetId, nodeId: string, on: boolean) => void;
  setViewport: (sheetId: SheetId, zoom: number, pan: Point) => void;
}

export type DocumentStore = DocumentData & DocumentActions;

export const useDocumentStore = create<DocumentStore>()(
  immer((set, get) => {
    /** Replace the document data with `update(data)`, unless it returns the same data */
    const updateDocument = (update: (data: DocumentData) => DocumentData) => {
      const { sheets, sheetOrder } = get();
      const next = update({ sheets, sheetOrder });
      if (next.sheets !== sheets || next.sheetOrder !== sheetOrder) {
        set(state => {
          state.sheets = castDraft(next.sheets);
          state.sheetOrder = next.sheetOrder;
        });
      }
    };

    /** Replace a sheet of a type with `update(sheet)`, unless it returns the same sheet */
    function updateSheet(
      id: SheetId,
      type: 'number',
      update: (sheet: NumberSheetV2) => NumberSheetV2
    ): void;
    function updateSheet(
      id: SheetId,
      type: 'calculator',
      update: (sheet: CalculatorSheetV2) => CalculatorSheetV2
    ): void;
    function updateSheet(id: SheetId, type: SheetV2['type'], update: (sheet: never) => SheetV2) {
      const sheet = get().sheets[id];
      if (sheet?.type !== type) {
        console.warn(`No ${type} sheet with id ${id}`);
        return;
      }
      const next = update(sheet as never);
      if (next !== sheet) {
        set(state => {
          state.sheets[id] = castDraft(next);
        });
      }
    }

    const number = (id: SheetId, update: (sheet: NumberSheetV2) => NumberSheetV2) =>
      updateSheet(id, 'number', update);
    const calculator = (id: SheetId, update: (sheet: CalculatorSheetV2) => CalculatorSheetV2) =>
      updateSheet(id, 'calculator', update);

    return {
      ...sheetsModel.emptyDocument(),

      load(document) {
        const data = sheetsModel.fromDocument(document);
        set(state => {
          state.sheets = castDraft(data.sheets);
          state.sheetOrder = data.sheetOrder;
          state.extra = data.extra;
        });
      },

      reset() {
        set(state => {
          state.sheets = {};
          state.sheetOrder = [];
          state.extra = undefined;
        });
      },

      getDocument() {
        return sheetsModel.toDocument(get());
      },

      addSheet: sheet => updateDocument(data => sheetsModel.addSheet(data, sheet)),
      removeSheet: id => updateDocument(data => sheetsModel.removeSheet(data, id)),
      moveSheet: (id, index) => updateDocument(data => sheetsModel.moveSheet(data, id, index)),
      renameSheet: (id, displayName) =>
        updateDocument(data => sheetsModel.renameSheet(data, id, displayName)),

      setNumberValue: (id, int) => number(id, sheet => numberModel.setNumberValue(sheet, int)),
      setNumberLowBits: (id, int, width) =>
        number(id, sheet =>
          numberModel.setNumberValue(
            sheet,
            numberModel.mergeLowBits(sheet.int, sheet.intResolution, int, width)
          )
        ),
      setNumberResolution: (id, resolution) =>
        number(id, sheet => numberModel.setNumberResolution(sheet, resolution)),
      setNumberSigns: (id, signMap) =>
        number(id, sheet => numberModel.setNumberSigns(sheet, signMap)),
      setNumberDefinitions: (id, definitions) =>
        number(id, sheet => numberModel.setNumberDefinitions(sheet, definitions)),
      setNumberDefinitionVisible: (id, type, bits, visible) =>
        number(id, sheet => numberModel.setNumberDefinitionVisible(sheet, type, bits, visible)),
      setNumberFormats: (id, converters) =>
        number(id, sheet => numberModel.setNumberFormats(sheet, converters)),
      setNumberWord: (id, bits, index, word) =>
        number(id, sheet => numberModel.setWord(sheet, bits, index, word)),
      toggleNumberBit: (id, bits, index, bit) =>
        number(id, sheet => numberModel.toggleBit(sheet, bits, index, bit)),
      applyNumberWordOperation: (id, bits, index, operation) =>
        number(id, sheet => numberModel.applyWordOperation(sheet, bits, index, operation)),
      setNumberColorPart: (id, index, part, byte) =>
        number(id, sheet => numberModel.setColorPart(sheet, index, part, byte)),
      setNumberColor: (id, index, rgba, withAlpha) =>
        number(id, sheet => numberModel.setColor(sheet, index, rgba, withAlpha)),
      toggleNumberSign: (id, bits, index) =>
        number(id, sheet => numberModel.toggleSign(sheet, bits, index)),

      addNode: (sheetId, node) =>
        calculator(sheetId, sheet => calculatorModel.addNode(sheet, node)),
      addWiredNode: (sheetId, node, wire) =>
        calculator(sheetId, sheet => calculatorModel.addWiredNode(sheet, node, wire)),
      moveNode: (sheetId, nodeId, x, y) =>
        calculator(sheetId, sheet => calculatorModel.moveNode(sheet, nodeId, x, y)),
      moveNodes: (sheetId, moves) =>
        calculator(sheetId, sheet => calculatorModel.moveNodes(sheet, moves)),
      changeFrames: (sheetId, change, moves) =>
        calculator(sheetId, sheet => calculatorModel.changeFrames(sheet, change, moves)),
      removeNode: (sheetId, nodeId) =>
        calculator(sheetId, sheet => calculatorModel.removeNode(sheet, nodeId)),
      removeNodes: (sheetId, ids) =>
        calculator(sheetId, sheet => calculatorModel.removeNodes(sheet, ids)),
      splitEdge: (sheetId, to, reroute) =>
        calculator(sheetId, sheet => calculatorModel.splitEdge(sheet, to, reroute)),
      setRerouteDirections: (sheetId, nodeId, directions) =>
        calculator(sheetId, sheet =>
          calculatorModel.setRerouteDirections(sheet, nodeId, directions)
        ),
      turnReroutes: (sheetId, ids) =>
        calculator(sheetId, sheet => calculatorModel.turnReroutes(sheet, ids)),
      connect: (sheetId, from, to, sockets) =>
        calculator(sheetId, sheet => calculatorModel.connect(sheet, from, to, sockets)),
      disconnectReceiver: (sheetId, to) =>
        calculator(sheetId, sheet => calculatorModel.disconnectReceiver(sheet, to)),
      disconnectPort: (sheetId, port) =>
        calculator(sheetId, sheet => calculatorModel.disconnectPort(sheet, port)),
      setInputCount: (sheetId, nodeId, inputCount) =>
        calculator(sheetId, sheet => calculatorModel.setInputCount(sheet, nodeId, inputCount)),
      setOperationFlags: (sheetId, nodeId, flags) =>
        calculator(sheetId, sheet => calculatorModel.setOperationFlags(sheet, nodeId, flags)),
      setOperationWrap: (sheetId, nodeId, wrap) =>
        calculator(sheetId, sheet => calculatorModel.setOperationWrap(sheet, nodeId, wrap)),
      setOperationAmount: (sheetId, nodeId, amount) =>
        calculator(sheetId, sheet => calculatorModel.setOperationAmount(sheet, nodeId, amount)),
      setOperationTargetBits: (sheetId, nodeId, targetBits) =>
        calculator(sheetId, sheet =>
          calculatorModel.setOperationTargetBits(sheet, nodeId, targetBits)
        ),
      setOperationFormat: (sheetId, nodeId, format) =>
        calculator(sheetId, sheet => calculatorModel.setOperationFormat(sheet, nodeId, format)),
      setOperationRounding: (sheetId, nodeId, rounding) =>
        calculator(sheetId, sheet => calculatorModel.setOperationRounding(sheet, nodeId, rounding)),
      setOperationTargetFormat: (sheetId, nodeId, targetFormat) =>
        calculator(sheetId, sheet =>
          calculatorModel.setOperationTargetFormat(sheet, nodeId, targetFormat)
        ),
      setOperationUnsigned: (sheetId, nodeId, unsigned) =>
        calculator(sheetId, sheet => calculatorModel.setOperationUnsigned(sheet, nodeId, unsigned)),
      toggleSelection: (sheetId, nodeId, selection) =>
        calculator(sheetId, sheet => calculatorModel.toggleSelection(sheet, nodeId, selection)),
      addBitRange: (sheetId, nodeId) =>
        calculator(sheetId, sheet => calculatorModel.addBitRange(sheet, nodeId, nanoid())),
      setBitRange: (sheetId, nodeId, rangeId, edit) =>
        calculator(sheetId, sheet => calculatorModel.setBitRange(sheet, nodeId, rangeId, edit)),
      removeBitRange: (sheetId, nodeId, rangeId) =>
        calculator(sheetId, sheet => calculatorModel.removeBitRange(sheet, nodeId, rangeId)),
      setComposerWords: (sheetId, nodeId, change) =>
        calculator(sheetId, sheet => calculatorModel.setComposerWords(sheet, nodeId, change)),
      setNumberNodeValue: (sheetId, nodeId, value) =>
        calculator(sheetId, sheet => calculatorModel.setNumberNodeValue(sheet, nodeId, value)),
      linkNumberNode: (sheetId, nodeId, refId) =>
        calculator(sheetId, sheet => calculatorModel.linkNumberNode(sheet, nodeId, refId)),
      unlinkNumberNode: (sheetId, nodeId, value) =>
        calculator(sheetId, sheet => calculatorModel.unlinkNumberNode(sheet, nodeId, value)),
      setNodeName: (sheetId, nodeId, name) =>
        calculator(sheetId, sheet => calculatorModel.setNodeName(sheet, nodeId, name)),
      setNumberNodeFormats: (sheetId, nodeId, converters) =>
        calculator(sheetId, sheet =>
          calculatorModel.setNumberNodeFormats(sheet, nodeId, converters)
        ),
      setMonitorFormats: (sheetId, nodeId, converters) =>
        calculator(sheetId, sheet => calculatorModel.setMonitorFormats(sheet, nodeId, converters)),
      setMonitorSigned: (sheetId, nodeId, signed) =>
        calculator(sheetId, sheet => calculatorModel.setMonitorSigned(sheet, nodeId, signed)),
      setLedMonitorColor: (sheetId, nodeId, color) =>
        calculator(sheetId, sheet => calculatorModel.setLedMonitorColor(sheet, nodeId, color)),
      setSwitchNodeOn: (sheetId, nodeId, on) =>
        calculator(sheetId, sheet => calculatorModel.setSwitchNodeOn(sheet, nodeId, on)),
      setViewport: (sheetId, zoom, pan) =>
        calculator(sheetId, sheet => calculatorModel.setViewport(sheet, zoom, pan)),
    };
  })
);

// Selectors

export function selectSheet(state: DocumentData, id: SheetId | null | undefined): SheetV2 | null {
  return (id && state.sheets[id]) || null;
}

export function selectNumberSheet(
  state: DocumentData,
  id: SheetId | null | undefined
): NumberSheetV2 | null {
  const sheet = selectSheet(state, id);
  return sheet?.type === 'number' ? sheet : null;
}

export function selectCalculatorSheet(
  state: DocumentData,
  id: SheetId | null | undefined
): CalculatorSheetV2 | null {
  const sheet = selectSheet(state, id);
  return sheet?.type === 'calculator' ? sheet : null;
}
