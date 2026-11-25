import { START_LOADING_TEXT } from '@shared/start-loader-html';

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
  // The start's loader (ui/start-loader; task 148). index.html draws `loading` itself, before any
  // script (vite.config.ts takes it from here)
  start: {
    loading: START_LOADING_TEXT,
    engine: 'Starting the engine',
    document: 'Opening {{name}}',
    documentUnnamed: 'Opening the document',
    failed: {
      wasm: 'The engine couldn’t be loaded: its WebAssembly file didn’t arrive',
      engine: 'The engine didn’t start',
    },
    retry: 'Retry',
  },
};
