import '@i18n';
import { historySnapshot } from './history';
import { useDocStore, type DocState } from './doc-store';
import { useOpenChain, type OpenChainState } from './open-chain';
import { useChainsStore } from './chains';
import { useSheetsStore } from './sheets-store';
import { useSheetStore } from './sheet-store';
import { useSourceStore } from './source-store';
import { useVariables } from './variables';
import type { ChainsState } from './chains';
import type { HeldSheet, SheetsState } from './sheets-store';
import type { SourceStoreState } from './source-store';

/**
 * Every data field of each store the document lives in is placed here: in the history's snapshot
 * (`saved`), rebuilt from what is (`derived`), or view and transient state (`view`). The records
 * name every key of their store's state, optional ones included, so a field added to a store fails
 * the type check until it is placed on purpose.
 */
type Placed = 'saved' | 'derived' | 'view';
type DataKeys<T> = {
  [K in keyof T]-?: T[K] extends (...args: never[]) => unknown ? never : K;
}[keyof T];

const shownSheet: Record<DataKeys<ReturnType<typeof useSheetStore.getState>>, Placed> = {
  nodes: 'saved',
  edges: 'saved',
  hideSpeedNotes: 'saved',
  frames: 'saved',
  chains: 'derived',
  variables: 'derived',
  nextId: 'derived',
  viewport: 'view',
  zStack: 'view',
  selected: 'view',
  selectedFrame: 'view',
  connectionState: 'view',
  hoveredPortKey: 'view',
  hoveredTwin: 'view',
  spacePressed: 'view',
  loads: 'view',
};

const heldSheet: Record<DataKeys<HeldSheet>, Placed> = {
  nodes: 'saved',
  edges: 'saved',
  hideSpeedNotes: 'saved',
  frames: 'saved',
  chains: 'derived',
  variables: 'derived',
  nextId: 'derived',
  viewport: 'view',
  zStack: 'view',
  drafts: 'view',
};

const tabs: Record<DataKeys<SheetsState>, Placed> = {
  tabs: 'saved',
  held: 'saved',
  activeId: 'view',
  documentLoad: 'view',
};

const chains: Record<DataKeys<ChainsState>, Placed> = {
  versions: 'saved',
  bases: 'saved',
  unreadable: 'saved',
  edited: 'saved',
  remembered: 'saved',
  superseded: 'saved',
  revision: 'derived',
};

const sources: Record<DataKeys<SourceStoreState>, Placed> = {
  sources: 'saved',
  nextId: 'derived',
};

const variables: Record<DataKeys<ReturnType<typeof useVariables.getState>>, Placed> = {
  read: 'saved',
};

const openChain: Record<DataKeys<OpenChainState>, Placed> = {
  levels: 'view',
  above: 'derived',
  refusal: 'view',
  flash: 'view',
};

const docInfo: Record<DataKeys<DocState>, Placed> = {
  docId: 'view',
  name: 'view',
  path: 'view',
  hasFile: 'view',
  savedFileBytes: 'view',
  dirty: 'view',
  viewChanged: 'view',
  isNew: 'view',
  busy: 'view',
  progress: 'view',
  lastWrite: 'view',
  message: 'view',
  reopen: 'view',
  hostMatch: 'view',
  closing: 'view',
  isTrusted: 'view',
};

/**
 * The functions each store holds. A data field whose type is a function would not be a required
 * key above, so the function-valued keys are pinned by name too: a new one, action or data, fails
 * until it is listed here on purpose.
 */
const sheetActions = [
  'addCheckRow',
  'addFrame',
  'addNode',
  'addPin',
  'addPlaced',
  'bringAllToFront',
  'bringToFront',
  'changeFrame',
  'clearSelection',
  'connect',
  'disconnect',
  'duplicateCheckRow',
  'editReport',
  'editRequest',
  'editTemplate',
  'editTree',
  'fillParams',
  'linkNumber',
  'load',
  'moveCheckRow',
  'moveFrames',
  'moveNode',
  'moveNodes',
  'removeCheckRow',
  'removeFrame',
  'removeNode',
  'removeNodes',
  'removePin',
  'renameTemplateSlot',
  'reset',
  'resizeNode',
  'rotateReroutes',
  'select',
  'selectFrame',
  'setAdvanced',
  'setBoundaries',
  'setBoundary',
  'setBypass',
  'setBytesForm',
  'setConnectionState',
  'setConverterParam',
  'setDiffView',
  'setEntropyView',
  'setHideSpeedNotes',
  'setHoveredPortKey',
  'setImageChannels',
  'setImageZoom',
  'setInputFields',
  'setMonitorEncoding',
  'setNodeName',
  'setNumberBase',
  'setParam',
  'setRepeat',
  'setRerouteDirections',
  'setSelected',
  'setSource',
  'setSpacePressed',
  'setTemplateRule',
  'setTemplateSyntax',
  'setViewport',
  'splitEdge',
  'unlinkNumber',
  'updateCheckRow',
  'updatePin',
];
const sheetsActions = ['add', 'close', 'loadAll', 'move', 'rename', 'select'];
const chainsActions = [
  'addUnreadable',
  'forgetChain',
  'forgetKept',
  'keepOnly',
  'loadRead',
  'reset',
  'setVersions',
  'supersede',
];
const sourceActions = ['newId', 'patch', 'put', 'remove', 'replaceAll', 'reset'];
const docActions = ['set'];

const functionKeys = (state: object) =>
  Object.entries(state)
    .filter(([, value]) => typeof value === 'function')
    .map(([key]) => key)
    .sort();

const saved = (fields: Record<string, Placed>) =>
  Object.keys(fields)
    .filter(key => fields[key] === 'saved')
    .sort();

describe('the fields the document keeps in its stores', () => {
  it('are in the snapshot when they are the document’s', () => {
    const snapshot = historySnapshot();
    expect(Object.keys(snapshot).sort()).toEqual([
      'chains',
      'sheets',
      'sources',
      'tabs',
      'variables',
    ]);
    expect(Object.keys(snapshot.sheets.a ?? Object.values(snapshot.sheets)[0]).sort()).toEqual(
      saved(shownSheet)
    );
    expect(saved(heldSheet)).toEqual(saved(shownSheet));
    expect(Object.keys(snapshot.chains).sort()).toEqual(saved(chains));
    expect(saved(tabs)).toEqual(['held', 'tabs']);
    expect(saved(sources)).toEqual(['sources']);
    expect(saved(variables)).toEqual(['read']);
  });

  it('pin the stores function-valued keys, so a function held as data is placed on purpose', () => {
    expect(functionKeys(useSheetStore.getState())).toEqual(sheetActions);
    expect(functionKeys(useSheetsStore.getState())).toEqual(sheetsActions);
    expect(functionKeys(useChainsStore.getState())).toEqual(chainsActions);
    expect(functionKeys(useSourceStore.getState())).toEqual(sourceActions);
    expect(functionKeys(useVariables.getState())).toEqual([]);
    expect(functionKeys(useOpenChain.getState())).toEqual([]);
    expect(functionKeys(useDocStore.getState())).toEqual(docActions);
  });

  it('are placed for the open definition and the documents own information', () => {
    expect(Object.keys(useOpenChain.getState()).sort()).toEqual(Object.keys(openChain).sort());
    const info = Object.keys(useDocStore.getState()).filter(key => key !== 'set');
    expect(info.sort()).toEqual(Object.keys(docInfo).sort());
    expect(saved(openChain)).toEqual([]);
    expect(saved(docInfo)).toEqual([]);
  });
});
