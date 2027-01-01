/**
 * What the documentation's page of shortcuts says: each place, and what each shortcut does there.
 * Only the documentation's build reads it, so the app doesn't carry it. A shortcut without a text
 * here doesn't compile.
 */
import type { ShortcutsTexts } from '@shared/docs/shortcuts-page';

const shortcuts: ShortcutsTexts = {
  title: 'Keyboard shortcuts',
  description:
    'Every key and every modified click of BinEye, by where it works. The app’s menus show the main ones beside their commands.',
  line: 'Every key and every modified click, by where it works',
  head: { does: 'What it does', keys: 'Keys' },
  places: {
    app: {
      title: 'Everywhere',
      line: 'A text field that you type in keeps its own undo. In VS Code, save, undo and redo are VS Code’s.',
    },
    macApp: { title: 'In the app on a Mac', line: 'The app’s menus have them too.' },
    documentation: { title: 'In the documentation', line: '' },
    sheet: {
      title: 'On a sheet with nodes',
      line: 'A calculator sheet of Words and a sheet of BitsMixer. Click a node to select it. Its keys work while you aren’t typing and no menu is open.',
    },
    bitsmixer: {
      title: 'On a sheet of BitsMixer',
      line: 'They act on the selected nodes, while you aren’t typing and no menu is open.',
    },
    sidebar: { title: 'In the operations sidebar', line: '' },
    tabs: {
      title: 'On a tab',
      line: 'The tabs of sheets, and those of the monitor sidebar. Click a tab or move to it with Tab first.',
    },
    menus: { title: 'In a menu', line: '' },
    fields: {
      title: 'In a node’s field',
      line: 'A text, a number or bytes set on a node.',
    },
    numbers: { title: 'In a number field', line: 'Besides the keys of every field.' },
    wordsFields: {
      title: 'In a number of Words',
      line: 'A number or a color on a bits sheet, and a Number of the calculator.',
    },
    panes: {
      title: 'On the edge of a sidebar',
      line: 'Move to it with Tab. The arrows are those of the way it moves.',
    },
    hexEditor: { title: 'In an Input’s hex editor', line: '' },
    queries: {
      title: 'In a query with suggestions',
      line: 'While the list of suggestions is open.',
    },
    report: { title: 'In a report’s text', line: '' },
    hexView: { title: 'In a Hex view', line: 'Click the view first, as for the others below.' },
    textView: { title: 'In a Text view', line: '' },
    treeView: { title: 'In a Tree view', line: '' },
    imageView: { title: 'In an Image view', line: 'While the picture is larger than the view.' },
    diff: { title: 'In a Diff', line: '' },
    check: { title: 'In a Check', line: '' },
    tree: { title: 'In a Tree', line: 'They act on the selected row.' },
    chainProperties: {
      title: 'In a chain’s properties',
      line: 'On the handle of a row, in the order of the ports and the parameters.',
    },
  },
  does: {
    'document.save': 'Save the document',
    'history.undo': 'Undo the last change',
    'history.redo': 'Redo the change undone last',
    'menu.open': 'Open the menu of the tab, the row or the file’s name in focus',
    'settings.close': 'Close the settings',

    'macApp.settings': 'Open the settings',
    'macApp.close': 'Close the document, or the monitor sidebar’s own window when it’s in front',

    'docs.search': 'Go to the search',
    'docs.back': 'Go back to the page before, in a browser and in VS Code',
    'docs.forward': 'Go forward again',
    'found.move': 'Move through the results',
    'found.open': 'Open the marked result',
    'found.clear': 'Clear the search, then leave it',

    'canvas.pan': 'Pan the sheet, from anywhere on it',
    'canvas.zoom': 'Zoom, even over something that scrolls',
    'selection.add': 'Add the node to the selection, or take it out',
    'selection.box': 'Draw a box on the empty canvas: the nodes it touches join the selection',
    'selection.all': 'Select all the nodes of the sheet',
    'selection.clear': 'Clear the selection',
    'selection.delete': 'Delete the selected nodes, with the focus on the sheet',
    'node.rename': 'Rename the selected node',
    'reroute.turn': 'Turn the selected Reroutes a quarter',
    'sheet.zoom': 'Zoom, or scroll what is under the pointer and can scroll',
    'wire.reroute': 'Put a Reroute on the wire',
    'reroute.fine': 'Turn a Reroute’s port in steps of 15°, not 45°',
    'node.name': 'Rename the node, or open the chain, whose header is clicked',
    'drag.cancel': 'Cancel moving a row',

    'node.bypass': 'Bypass the selected nodes, or turn them on again',
    'selection.copy': 'Copy the selected nodes, with the wires between them',
    'selection.cut': 'Cut the selected nodes',
    'sheet.paste': 'Paste nodes, a picture, files or text from the clipboard',
    'selection.duplicate': 'Duplicate the selected nodes',
    'chain.collapse': 'Collapse the selection into a chain',
    'chain.open': 'Open the selected chain',
    'chain.leave': 'Leave the open chain, with nothing selected',

    'entry.pin': 'Pin the entry in focus, or unpin it',
    'sidebar.first': 'Add the best match, from the search box',
    'sidebar.clear': 'Clear the search, in the search box',
    'sidebar.move': 'Move from the search box to the list, and through it',
    'sidebar.add': 'Add the entry in focus',

    'tabs.move': 'Move to the tab before or after',
    'tabs.ends': 'Move to the first or the last tab',
    'tabs.show': 'Show the tab in focus',
    'tabs.rename': 'Rename the tab, or keep it open when it is a temporary one',
    'tabs.close': 'Close the tab',
    'tabs.drag': 'Move the tab to another place; Escape leaves it where it was',
    'tab.left': 'Move the tab one place to the left',
    'tab.right': 'Move the tab one place to the right',

    'menus.move': 'Move through the items',
    'menus.ends': 'Move to the first or the last item',
    'menus.pick': 'Choose the item',
    'menus.submenu': 'Open a submenu, and close it',
    'menus.close': 'Close the menu',

    'fields.edit': 'Start editing the field in focus',
    'fields.keep': 'Keep what you typed',
    'fields.keepLines': 'Keep what you typed, in a field of several lines',
    'fields.cancel': 'Put the old value back',

    'numbers.step': 'One step up or down',
    'numbers.leap': 'A larger step up or down, ten times for most',
    'numbers.bounds': 'The smallest and the largest value',

    'wordsFields.keep': 'Set the number or the color typed',
    'wordsFields.cancel': 'Put the old one back',
    'wordsFields.step': 'One up or down, in the fields of a bit range',
    'wordsFields.leap': 'Eight up or down, in the fields of a bit range',

    'panes.size': 'Make it wider or narrower',
    'panes.bounds': 'Its smallest and its largest size',
    'panes.reset': 'Back to its first size',

    'hexEditor.move': 'Move the caret',
    'hexEditor.row': 'Move to the start or the end of the row',
    'hexEditor.ends': 'Move to the first or the last byte',
    'hexEditor.select': 'Select up to there; any key that moves selects with Shift',
    'hexEditor.all': 'Select every byte',
    'hexEditor.insert': 'Switch between inserting and overwriting',
    'hexEditor.leave': 'Leave the editor',

    'queries.move': 'Move through the suggestions',
    'queries.take': 'Take the marked one',
    'queries.close': 'Close the list, and keep the text',

    'report.bold': 'Make the text bold',
    'report.italic': 'Make the text italic',
    'report.link': 'Make the text a link',
    'report.slot': 'Show the options of the slot at the caret',

    'hexView.scroll': 'Scroll by a row, by a page, or to an end',
    'hexView.clear': 'Clear the selection',

    'textView.scroll': 'Scroll by a row, by a page, or to an end',
    'textView.select': 'Extend the selection to there',
    'textView.all': 'Select the whole text',
    'textView.copy': 'Copy the selected text, or all of it',

    'treeView.move': 'Move by a row, by a page, or to an end',
    'treeView.open': 'Open the row, or go to the first one in it',
    'treeView.fold': 'Fold the row, or go to the one it is in',
    'treeView.copy': 'Copy the row',

    'imageView.pan': 'Move the picture',
    'imageView.sideways': 'Move the picture sideways',

    'diff.scroll': 'Scroll by a row, by a page, or to an end',
    'diff.sideways': 'Scroll a long line sideways',

    'check.move': 'Move through the checks',
    'check.edit': 'Choose the comparison of the selected check',

    'tree.move': 'Move through the rows',
    'tree.edit': 'Edit the row',
    'tree.newLine': 'Start a new line in a text value; Enter alone keeps it',
    'tree.up': 'Move the row up among those beside it',
    'tree.down': 'Move the row down among those beside it',
    'tree.nest': 'Move the row into the object or the list before it',

    'chainProperties.order': 'Move the row up or down',
  },
};

export default shortcuts;
