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
  session: {
    restore: {
      unreadable:
        'The previous session could not be restored. It was kept, and {{tool}} started with an empty session',
      newerVersion:
        'The previous session was saved by a newer version of {{tool}} and could not be restored. It was kept, and {{tool}} started with an empty session',
    },
  },
  crash: {
    title: 'Something went wrong',
    reload: 'Reload',
    startEmpty: 'Start with an empty session',
    startEmptyHint: 'Starts {{tool}} with no sheets. The current session is kept as a backup.',
  },
  file: {
    open: {
      error: 'An error occurred while opening the file',
    },
    save: {
      error: 'An error occurred while saving the file',
    },
  },
};
