import { START_LOADING_TEXT } from '@shared/ui/start-loader-html';

export default {
  new: 'New',
  open: 'Open',
  save: 'Save',
  saveAs: 'Save As',
  close: 'Close',
  more: 'More',
  copy: 'Copy',
  copyToClipboard: 'Copy to Clipboard',
  clipboard: {
    copied: 'Copied',
    retry: 'Clipboard needs focus or a fresh click. Try Copy again.',
    refused: 'Clipboard writing is blocked',
    failed: 'Clipboard write failed',
  },
  delete: 'Delete',
  remove: 'Remove',
  // A node's, a chain port's and a sheet's name, in both tools
  names: {
    rename: 'Rename…',
    copyId: 'Copy ID',
    nameLong: 'A name has at most {{max}} characters.',
    nameControl: 'A name can’t have line breaks or control characters.',
    nodeTaken: 'Another node on this sheet is named “{{name}}”.',
    inputTaken: 'Another input of this chain is named “{{name}}”.',
    outputTaken: 'Another output of this chain is named “{{name}}”.',
    secretName: 'Use letters, digits and _, no digit first, at most 64.',
    sheetTaken: 'Another sheet is named “{{name}}”.',
  },
  // One of the eight colours of a chain's card or a frame, by its place
  colourN: 'Colour {{n}}',
  copyValue: 'Copy Value',
  copyAllValues: 'Copy All Values',
  attach: 'Attach',
  detach: 'Detach',
  cancel: 'Cancel',
  discard: 'Discard',
  confirm: 'Confirm',
  yes: 'Yes',
  no: 'No',
  ok: 'OK',
  reset: 'Reset',
  clear: 'Clear',
  none: 'None',
  // At the end of an exported file, before the app's linked name
  madeWith: 'Made with',
  // The file row (ui/file-toolbar)
  fileToolbar: {
    newMenu: 'New document of a kind',
    openMenu: 'Recent documents',
    saveMenu: 'More ways to save',
    unsaved: 'Unsaved changes',
    // The menu of a right-click on the document's name
    showInFolder: 'Show in folder',
    copyName: 'Copy file name',
    copyPath: 'Copy full path',
    folderFailed: 'The folder didn’t open: {{message}}',
  },
  // The documents opened or saved last, in the desktop app (features/recent)
  recent: {
    title: 'Recent',
    showAll: 'Show all',
    clear: 'Clear the list…',
    clearTitle: 'Clear the list',
    clearText: 'Are you sure you want to clear the recent opened files list?',
    clearYes: 'Clear',
    offTitle: 'Turn off recent documents',
    offYes: 'Turn off',
    offText: 'This also clears the list. Continue?',
    cancel: 'Cancel',
    yesterday: 'Yesterday',
    missing: 'Missing',
    goneTitle: 'File not found',
    goneText: '{{path}} was moved or deleted. Remove it from the list?',
    takeOut: 'Remove',
    // Where BinEye sees only the files the user gives it
    pickAgain: 'Pick again',
    pickTitle: 'Pick the file again',
    pickText: 'BinEye can’t see {{path}} any more. Pick it again to open it.',
    pick: 'Pick…',
    setting: {
      title: 'Recent documents',
      keep: 'Keep a list of recent documents',
      keepHint: 'The last 20 documents, on the start screen and beside Open.',
    },
  },
  // Undo and redo in the tools with a history (features/history)
  history: {
    undo: 'Undo',
    redo: 'Redo',
    undoStep: 'Undo {{step}}',
    redoStep: 'Redo {{step}}',
    hint: '{{label}} ({{keys}})',
  },
  // Copy, Cut and Duplicate for a sheet's nodes
  copyNodes: {
    copy: 'Copy',
    cut: 'Cut',
    duplicate: 'Duplicate',
    byKeys: 'Press {{keys}} to copy',
    byKeysCut: 'Press {{keys}} to cut',
  },
  // The Paste command of a node sheet: its words say what is on the clipboard, when that's known
  // (features/node-canvas/canvas/paste-command.ts)
  paste: {
    any: 'Paste',
    nodes: 'Paste nodes',
    node: 'Paste node',
    files: 'Paste files',
    picture: 'Paste picture',
    text: 'Paste text',
    hint: '{{label}} ({{keys}})',
    nothing: 'Nothing on the clipboard can be pasted here',
    byKeys: 'Press {{keys}} to paste',
    maybeFiles: 'Nothing to paste. If you copied files, press {{keys}}',
  },
  sheetTabs: {
    label: 'Sheets',
    close: 'Close sheet',
    add: 'Add sheet',
    closeTitle: 'Close the sheet',
    emptyTitle: 'Sheet name cannot be empty.',
  },
  // A node sheet's view controls (features/node-canvas/ui/view-controls.tsx)
  viewControls: {
    resetZoom: 'Reset Zoom',
    centerFit: 'Center & Fit',
    more: 'More view controls',
  },
  // What a drag on a node sheet's empty canvas does (features/node-canvas/ui/canvas-drag-toggle.tsx)
  canvasDrag: {
    label: 'Drag on the sheet',
    move: 'Move',
    moveHint: 'Drag the sheet to move it\n{{key}}+drag selects nodes',
    select: 'Select',
    selectHint: 'Drag over nodes to select them\n{{key}}+drag moves the sheet',
  },
  // A node sheet's Export menu and its setting (features/node-canvas/ui/export-menu.tsx)
  sheetExport: {
    export: 'Export',
    asSvg: 'Export as SVG…',
    asPng: 'Export as PNG…',
    pngScale: 'PNG scale',
    pngScaleOption: '{{scale}}×',
    pngScaleReduced: 'Exported at {{scale}}× to stay within the image size limit',
    notMeasured: 'Nodes are not measured yet; try again',
    failed: 'Export failed: {{message}}',
    svgFileType: 'SVG Image',
    pngFileType: 'PNG Image',
    scaleSetting: 'PNG export scale',
    scaleSettingHint: 'The exported PNG is this many times the sheet’s size.',
  },
  // The operations sidebar of a node sheet (features/node-canvas/picker/ops-sidebar.tsx)
  opsSidebar: {
    search: 'Search operations',
    clear: 'Clear the search',
    noMatch: 'Nothing matches “{{query}}”',
    addHint: 'Click to add, or drag onto the sheet',
    // The pins
    pinned: 'Pinned',
    pin: 'Pin to the top',
    unpin: 'Unpin',
    pinHint: 'P, or the pin on the right: pin it to the top of the list',
    unpinHint: 'Pinned to the top: P, or the pin, unpins it',
    // The panel: its edge resizes it, the toolbar's button closes it, its groups fold
    close: 'Close the operations panel',
    open: 'Open the operations panel',
    resize: 'Resize the panel',
    resizeHint: 'Drag to resize, double-click for the default width',
    fold: 'Fold',
    unfold: 'Unfold',
    count_one: '{{count}} entry',
    count_other: '{{count}} entries',
  },
  // The monitor sidebar of a node sheet (features/node-canvas/monitor-sidebar/)
  monitorSidebar: {
    title: 'Monitors',
    open: 'Open the monitor sidebar',
    close: 'Close the monitor sidebar',
    resize: 'Resize the monitor sidebar',
    resizeHint: 'Drag to resize, double-click for the default width',
    tabs: 'Monitors in the sidebar',
    temporary: 'temporary',
    closeTab: 'Close tab',
    empty: 'Select a monitor to show it here.',
    noInput: 'Connect an input.',
    pin: 'Pin tab',
    unpin: 'Unpin tab',
    pinHint: 'Keep this tab: the next monitor chosen opens in a tab of its own',
    unpinHint: 'Make this the tab the next monitor chosen replaces',
    reveal: 'Reveal monitor on canvas',
    // Of a tab that edits a node which isn't a monitor
    revealNode: 'Reveal on canvas',
    // The strip's lock on the view shown
    lock: {
      name: 'Lock this view',
      lockHint: 'Lock this view: selecting monitors won’t change it',
      unlockHint: 'Unlock: follow the selected monitor',
    },
    // The panes of the sidebar's own window
    panes: {
      splitRight: 'Split right',
      splitDown: 'Split down',
      moveNext: 'Move to the next pane',
      movePrevious: 'Move to the previous pane',
      close: 'Close pane',
      // Why a tab can't be split off
      noRoom: 'The window is too small',
      most: 'At most {{count}} panes',
      resize: 'Resize the panes',
      resizeHint: 'Drag to resize, double-click to make the panes equal',
    },
    // The sidebar's own window
    window: {
      // The toolbar's button
      openSidebar: 'Open the monitor sidebar in a window',
      showSidebar: 'Show the sidebar’s window',
      // A monitor's own menu and its tab's
      open: 'Open in a window',
      show: 'Show in the window',
      blocked:
        'The browser blocked the sidebar’s window. Allow pop-ups for this site, then open it again.',
      failed: 'The sidebar’s window could not be loaded.',
    },
  },
  // The drop-to-add popover (features/node-canvas/picker/drop-add-popover.tsx): a wire
  // let go on empty canvas, and the tool's list of what can go there
  dropAdd: {
    searchPlaceholder: 'Search…',
    none: 'Nothing fits here',
    // What the wire let go carries, or the port one was drawn backwards from takes; `type` is in the
    // tool's words, as in the ports' hover
    carrying: 'The wire carries {{type}}',
    wanted: 'The port wants {{type}}',
    // After an entry's title: the port of it the wire lands on
    into: 'into {{port}}',
    from: 'from {{port}}',
  },
  // A port's hover (features/node-canvas/nodes/port-hover.ts): `types` is what it carries, in the
  // tool's words ("a number")
  ports: {
    in: '{{types}} in',
    out: '{{types}} out',
    // A port among others on its side: "Passed: true or false out"
    named: '{{label}}: {{sentence}}',
    free: 'Not wired.',
    wiredFrom: 'Wired from {{source}}.',
    wiredTo: 'Wired to {{targets}}.',
    // Past three targets: "Hex view, Text view and 2 more"
    more: '{{count}} more',
    // Words in a list: "bytes, text or a number", "Hex view and Text view"
    comma: ', ',
    or: '{{list}} or {{last}}',
    and: '{{list}} and {{last}}',
    // The canvas's legend (features/node-canvas/ui/port-legend.tsx): the ? beside its zoom controls
    legend: {
      button: 'What the ports mean',
      title: 'Ports',
      types: 'The shape is the type',
      state: 'The strength is the wire',
      free: 'Not wired',
      wired: 'Wired',
      sides: 'The colour is the side',
      input: 'An input',
      output: 'An output',
      invalid: "Invalid: its value can't be used",
    },
  },
  // The selected nodes, in both tools (features/node-canvas/nodes/selection-actions.tsx)
  selection: {
    connected: 'Select connected nodes',
    connectedNone: 'Nothing to add',
    delete: 'Delete the selected nodes',
    // The bar over the canvas while several nodes are selected
    bar: 'Selected nodes',
    count: '{{count}} selected',
    connectedShort: 'Select connected',
    deleteShort: 'Delete',
    clear: 'Clear the selection',
  },
  // A frame around nodes (features/node-canvas/frames)
  frames: {
    frame: 'Frame',
    full: 'A sheet has at most {{max}} frames',
    titleHere: 'Title',
    titleLong: 'A title has at most {{max}} characters.',
    rename: 'Rename…',
    fit: 'Fit to its nodes',
    selectNodes: 'Select its nodes',
    noNodes: 'No nodes in it',
    remove: 'Remove frame',
  },
  // A junction node's menu (features/node-canvas/nodes/junction-node.tsx)
  junction: {
    turn: 'Turn a quarter',
    reset: 'Reset directions',
    turnInput: 'Drag to turn the input socket',
    turnOutput: 'Drag to turn the output socket',
    delete: 'Delete',
  },
  // The start's loader (ui/start-loader; ). index.html draws `loading` itself, before any
  // script (vite.config.ts takes it from here)
  start: {
    loading: START_LOADING_TEXT,
    engine: 'Starting the engine',
    document: 'Opening {{name}}',
    documentUnnamed: 'Opening the document',
    failed: {
      wasm: 'The engine couldn’t be loaded: its WebAssembly file didn’t arrive',
      // The web, offline, with no copy of the engine kept yet
      offline: 'BitsMixer needs to be opened once while online before it works offline',
      engine: 'The engine didn’t start',
    },
    retry: 'Retry',
  },
  // The settings screen (features/settings)
  settings: {
    title: 'Settings',
    open: 'Settings',
    close: 'Close the settings',
    groupApp: 'App',
    groupTools: 'Tools',
    general: 'General',
    appearance: 'Appearance',
    appearances: { system: 'System', light: 'Light', dark: 'Dark' },
    showTooltips: 'Show tooltips',
    showTooltipsHint: 'Errors and cut-off text are always shown.',
    loading: 'Loading…',
    loadFailed: 'This section couldn’t load.',
    about: 'About',
    version: 'Version {{version}}',
    storedHere: 'Settings and documents are stored on this device.',
    mayBeCleared: 'The browser may clear what is stored on this device when space runs low.',
    privacy: 'Privacy policy',
    license: 'License',
    sourceCode: 'Source code',
    thirdParty: 'Third-party notices',
    freeSoftware:
      'BinEye is free software under the GNU AGPL, version 3. What you make with it is yours.',
    installNotes: 'Install notes',
    // The AppImage's entry in the applications menu
    menuEntry: {
      title: 'Applications menu',
      offer: 'Shows BinEye with its icon, and opens its documents with a double click.',
      add: 'Add to menu',
      added: 'BinEye is in the menu.',
      elsewhere: 'BinEye is in the menu already, added by another program.',
      remove: 'Remove',
      otherVersion: 'The menu starts another copy of BinEye:',
      useThis: 'Use this version',
      replaceTitle: 'Replace the menu entry',
      replaceText:
        'BinEye is in the menu already, added by hand or by another program. Replace that entry?',
      replace: 'Replace',
      cancel: 'Cancel',
      addFailed: 'BinEye couldn’t be added to the menu: a file couldn’t be written.',
      removeFailed: 'BinEye couldn’t be removed from the menu: a file couldn’t be deleted.',
    },
    agents: {
      title: 'Agents',
      folders: 'Folders agents can use',
      about:
        'An AI agent reads documents and files only in these folders, and writes only in those set to “Read and write”. It can’t change this list.',
      none: 'No folders yet: agents can read no file of yours.',
      add: 'Add folder',
      access: 'What agents may do in {{folder}}',
      read: 'Read',
      readWrite: 'Read and write',
      remove: 'Remove {{folder}}',
      use: 'Let agents use BinEye',
      useHint:
        'An AI agent, such as Claude Code, can then work with your files through BinEye, and with the documents open in it: read, run and change them, a step at a time that you can undo. BinEye asks you before it lets an agent at its windows.',
      setup: {
        title: 'Set up an agent',
        about:
          'Copy one of these into the agent. It starts BinEye’s server by itself when it needs it. Copying also turns on “Let agents use BinEye” above.',
        claudeCode: 'Claude Code: run this in a terminal',
        json: 'Other agents: add this to their MCP settings',
        copy: 'Copy the setup for {{agent}}',
        agentClaudeCode: 'Claude Code',
        agentOther: 'other agents',
        both: 'If the agent already has a “bineye” server, such as bineye-cli’s, this one takes its place: it does the same, and works with the open app too. In Claude Code, remove the old one first: {{command}}',
        moved:
          'BinEye was moved since you copied the setup, so agents can’t start it there any more. Copy it again: Claude Code’s now takes the old one away first, and in other agents, replace the “bineye” entry.',
        translocated:
          'macOS runs this copy of BinEye from a temporary place, so agents couldn’t find it later. Move BinEye to the Applications folder, open it from there, and the setup shows here.',
      },
      allowed: 'Allowed agents',
      allowedAbout: 'You chose “Always allow” for these: BinEye doesn’t ask about them again.',
      disallow: 'Remove {{name}}',
    },
  },
  agents: {
    question: {
      title: 'Let {{name}} use BinEye?',
      titleUnnamed: 'Let an agent use BinEye?',
      text: 'It can read, run and change the documents open in BinEye, and open and close documents. You see its changes at once, and can undo them. It asks you before it saves over a file of yours.\nFiles it reads and writes only in the folders you chose in Settings, Agents.',
      once: 'Allow once',
      always: 'Always allow',
      no: 'Don’t allow',
    },
    /** The name the server gives for an agent that says none: the same text as mcp.app.agent */
    unnamed: 'An agent',
    notDrawn: 'the tool isn’t ready.',
    /** Once for each document it would save over; `no` leaves the file as it is */
    save: {
      title: 'Let {{name}} save to {{file}}?',
      save: 'Save',
      no: 'Don’t save',
    },
    /** A window an agent started closes, and what is unsaved in it wouldn't come back */
    leave: {
      title: 'Save the changes to {{name}}?',
      text: 'An agent opened this window. The changes are lost when it closes without saving.',
      save: 'Save',
      no: 'Don’t save',
    },
    /** An agent's step in the undo of the document it changed */
    step: {
      name: '{{name}}: {{what}}',
      nodesAdded_one: '{{count}} node added',
      nodesAdded_other: '{{count}} nodes added',
      sheetsAdded_one: '{{count}} sheet added',
      sheetsAdded_other: '{{count}} sheets added',
      nodesRemoved_one: '{{count}} node removed',
      nodesRemoved_other: '{{count}} nodes removed',
      sheetsRemoved_one: '{{count}} sheet removed',
      sheetsRemoved_other: '{{count}} sheets removed',
      chainsRemoved_one: '{{count}} chain removed',
      chainsRemoved_other: '{{count}} chains removed',
      nodesMoved_one: '{{count}} node moved',
      nodesMoved_other: '{{count}} nodes moved',
      nodesChanged_one: '{{count}} node changed',
      nodesChanged_other: '{{count}} nodes changed',
      wiresAdded_one: '{{count}} wire added',
      wiresAdded_other: '{{count}} wires added',
      wiresRemoved_one: '{{count}} wire removed',
      wiresRemoved_other: '{{count}} wires removed',
      framesAdded_one: '{{count}} frame added',
      framesAdded_other: '{{count}} frames added',
      framesRemoved_one: '{{count}} frame removed',
      framesRemoved_other: '{{count}} frames removed',
      framesChanged_one: '{{count}} frame changed',
      framesChanged_other: '{{count}} frames changed',
      edited: 'edited',
    },
    connected_one: 'An agent is connected',
    connected_other: '{{count}} agents are connected',
    stop: 'Stop',
    stopNamed: 'Stop {{name}}',
  },
  startScreen: {
    // The side bar's first link
    open: 'Start screen',
  },
  help: {
    // The documentation, in the side menu and on the start screen
    open: 'Documentation',
    back: 'Back',
    notFound: 'Page not found',
    notFoundText: 'There is no help page at {{address}}.',
    loadFailed: 'This page didn’t load. Check your connection and try again.',
    retry: 'Try again',
    versions: 'Versions',
    license: 'The license',
    thirdParty: 'Third-party notices',
  },
  updates: {
    title: 'Updates',
    question: 'Check for updates automatically?',
    questionText:
      'BinEye asks bineye.lytrax.io for its newest version.\nThe request says which version you have, and nothing else. You can change this in Settings.',
    yes: 'Yes, check',
    no: 'No',
    setting: 'Check for updates automatically',
    settingHint:
      'BinEye asks bineye.lytrax.io for its newest version. The request says which version you have, and nothing else.',
    checkNow: 'Check now',
    checking: 'Checking…',
    notChecked: 'Not checked yet.',
    newest: 'BinEye {{version}} is the newest version.',
    ahead: 'You have BinEye {{current}}. The newest released version is {{version}}.',
    available: 'BinEye {{version}} is available',
    checkedToday: 'Checked today at {{time}}.',
    checkedYesterday: 'Checked yesterday at {{time}}.',
    checkedOn: 'Checked on {{date}} at {{time}}.',
    offline: 'bineye.lytrax.io couldn’t be reached. Is this device online?',
    timeout: 'bineye.lytrax.io didn’t answer in time.',
    http: 'bineye.lytrax.io answered with an error ({{status}}).',
    invalid: 'The answer of bineye.lytrax.io couldn’t be read.',
    youHave: 'You have {{version}}',
    download: 'Download',
    whatsNew: 'What’s new',
    skip: 'Skip this version',
    byBrowser: 'In the browser, BinEye updates itself.',
    byMicrosoftStore: 'The Microsoft Store updates BinEye.',
    bySnapStore: 'The Snap Store updates BinEye.',
    byFlatpak: 'Flatpak updates BinEye.',
    byNobody: 'This copy of BinEye doesn’t check for updates.',
  },
};
