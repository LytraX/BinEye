import { START_LOADING_TEXT } from '@shared/ui/start-loader-html';

export default {
  new: 'New',
  open: 'Open',
  save: 'Save',
  saveAs: 'Save As',
  close: 'Close',
  or: 'or',
  copy: 'Copy',
  copyToClipboard: 'Copy to Clipboard',
  delete: 'Delete',
  remove: 'Remove',
  copyValue: 'Copy Value',
  copyAllValues: 'Copy All Values',
  attach: 'Attach',
  detach: 'Detach',
  cancel: 'Cancel',
  confirm: 'Confirm',
  yes: 'Yes',
  no: 'No',
  ok: 'OK',
  reset: 'Reset',
  clear: 'Clear',
  none: 'None',
  // A node sheet's view controls (features/node-canvas/ui/view-controls.tsx)
  viewControls: {
    resetZoom: 'Reset Zoom',
    centerFit: 'Center & Fit',
    dragLock: 'Drag Lock',
  },
  // The drop-to-add popover (features/node-canvas/picker/drop-add-popover.tsx, task 160): a wire
  // let go on empty canvas, and the tool's list of what can go there
  dropAdd: {
    searchPlaceholder: 'Search…',
    none: 'Nothing fits here',
  },
  // A junction node's menu (features/node-canvas/nodes/junction-node.tsx, task 160)
  junction: {
    turn: 'Turn a quarter',
    inputSide: 'Input side',
    outputSide: 'Output side',
    delete: 'Delete',
    left: 'Left',
    right: 'Right',
    top: 'Top',
    bottom: 'Bottom',
  },
  // The start's loader (ui/start-loader; task 148). index.html draws `loading` itself, before any
  // script (vite.config.ts takes it from here)
  start: {
    loading: START_LOADING_TEXT,
    engine: 'Starting the engine',
    document: 'Opening {{name}}',
    documentUnnamed: 'Opening the document',
    failed: {
      wasm: 'The engine couldn’t be loaded: its WebAssembly file didn’t arrive',
      // The web, offline, with no copy of the engine kept yet (task 148 fix 1)
      offline: 'BitsMixer needs to be opened once while online before it works offline',
      engine: 'The engine didn’t start',
    },
    retry: 'Retry',
  },
};
