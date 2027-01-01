export default {
  unexpectedError: 'An unexpected error occurred',
  document: {
    store: {
      unstoredDocument: 'Unstored Document',
    },
    load: {
      invalidJson: 'Failed to parse document data: Invalid JSON',
      invalidStructure: 'Invalid {{tool}} document data structure',
      notToolDocument: 'The provided document is not of a recognized format',
      newerVersion:
        'This document was made with a newer version of {{tool}}. Update {{tool}} to open it',
      invalidSheetValue: 'The value of sheet "{{sheet}}" is not a valid number',
      invalidNodeValue: 'The value of node "{{node}}" in sheet "{{sheet}}" is not a valid number',
    },
  },
  update: {
    available: 'A new version of {{tool}} is available',
    reload: 'Reload',
  },
  session: {
    restore: {
      unreadable:
        'The previous session could not be restored. It was kept, and {{tool}} started with an empty session',
      newerVersion:
        'The previous session was saved by a newer version of {{tool}} and could not be restored. It was kept, and {{tool}} started with an empty session',
    },
  },
  vscode: {
    protocolMismatch:
      'This {{tool}} editor and the {{tool}} extension do not match (editor protocol {{app}}, extension protocol {{extension}}). Reload the window; if that does not help, reinstall the extension. The document is not changed.',
    unreadableDocument:
      '{{error}}. Fix the text (Reopen Editor With… > Text Editor) or undo the change; {{tool}} shows the document again when it can read it.',
  },
  crash: {
    title: 'Something went wrong',
    reload: 'Reload',
    startEmpty: 'Start with an empty session',
    startEmptyHint: 'Starts {{tool}} with no sheets. Unsaved work is kept.',
    startEmptyWordsHint: 'Starts {{tool}} with no sheets. The current session is kept as a backup.',
  },
  file: {
    open: {
      error: 'An error occurred while opening the file',
    },
    save: {
      error: 'An error occurred while saving the file',
      'file-read-only': 'This file is read-only',
      'folder-read-only': 'This folder is read-only',
      'save-file-open': 'Another program has the file open; close it and try again',
      'disk-full': 'The disk is full',
      'own-file-emptied': 'Your file is empty until you save it again',
      'save-stage-kept':
        'BinEye couldn’t finish writing the file. The complete data is kept at {{path}}',
      leftBeside: 'The file is saved, but a temporary file beside it couldn’t be removed: {{path}}',
    },
    // A Save over a file that another program has changed
    changed: {
      title: 'File changed',
      text: '{{name}} was changed by another program.',
      replace: 'Replace',
      saveAs: 'Save as…',
    },
    unsaved: {
      title: 'Unsaved changes',
      text: 'Discard the changes to {{name}}?',
    },
  },
  link: {
    open: {
      error: 'An error occurred while opening the link',
    },
  },
};
