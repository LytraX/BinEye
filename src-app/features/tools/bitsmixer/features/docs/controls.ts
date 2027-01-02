/**
 * What each node offers to press or to choose, by the app's own names for it, for its page in the
 * documentation: where it is on the node, and the key of its name. What each does is in
 * src-app/i18n/languages/en/docs-bitsmixer.ts, which doesn't compile without a text for every one.
 */
import type { TranslationKey } from '@i18n';
import type { EntryKind } from '@shared/tools/bitsmixer/node-entries';

/** Where a control is: in the node itself, on its bar, in the bar's ⋯, in the node's menu, or in its editor in the sidebar */
export type ControlPlace = 'node' | 'bar' | 'options' | 'menu' | 'sidebar';

/** A text's key, or a parameter of the op the node is in the engine, which names its own */
export type ControlName = TranslationKey | `param:${string}`;

type Control = readonly [ControlPlace, ControlName];

/** What every view's bar and menu have */
const VIEW = {
  save: ['bar', 'tools.bitsmixer.sources.actions.saveDataAs'],
  window: ['menu', 'ui.monitorSidebar.window.open'],
} as const;

export const CONTROLS = {
  file: {
    choose: ['node', 'tools.bitsmixer.nodes.file.choose'],
    replace: ['node', 'tools.bitsmixer.nodes.file.replace'],
  },
  input: {
    hex: ['bar', 'tools.bitsmixer.nodes.input.hex'],
    text: ['bar', 'tools.bitsmixer.nodes.input.text'],
    encoding: ['bar', 'tools.bitsmixer.nodes.report.options.encoding'],
    lineEnds: ['bar', 'tools.bitsmixer.nodes.input.lineEnds.enter'],
    load: ['bar', 'tools.bitsmixer.nodes.input.load'],
    clear: ['bar', 'tools.bitsmixer.nodes.input.clear'],
    copy: ['bar', 'tools.bitsmixer.nodes.input.copy'],
  },
  'input.number': {
    kind: ['node', 'tools.bitsmixer.nodes.numberInput.kind'],
    width: ['node', 'tools.bitsmixer.nodes.numberInput.width'],
  },
  'request.http': {
    method: ['node', 'tools.bitsmixer.nodes.request.method'],
    send: ['node', 'tools.bitsmixer.nodes.request.send'],
    only: ['node', 'tools.bitsmixer.nodes.request.ways.only'],
    start: ['node', 'tools.bitsmixer.nodes.request.ways.start'],
    when: ['node', 'tools.bitsmixer.nodes.request.when.press'],
    edit: ['node', 'tools.bitsmixer.sidebar.edit'],
    parameters: ['sidebar', 'tools.bitsmixer.nodes.request.tabs.parameters'],
    signIn: ['sidebar', 'tools.bitsmixer.nodes.request.tabs.signIn'],
    headers: ['sidebar', 'tools.bitsmixer.nodes.request.tabs.headers'],
    body: ['sidebar', 'tools.bitsmixer.nodes.request.tabs.body'],
    follow: ['sidebar', 'tools.bitsmixer.nodes.request.options.follow'],
    limit: ['sidebar', 'tools.bitsmixer.nodes.request.options.limit'],
    largest: ['sidebar', 'tools.bitsmixer.nodes.request.options.largest'],
    save: ['sidebar', 'tools.bitsmixer.nodes.request.options.save'],
    keepCopy: ['menu', 'tools.bitsmixer.nodes.request.keepCopy'],
    keepCookies: ['menu', 'tools.bitsmixer.nodes.request.keepCookies.openOnNode'],
    remove: ['menu', 'tools.bitsmixer.nodes.request.removeReply.open'],
  },
  'input.list': {
    items: ['node', 'param:itemType'],
    mark: ['node', 'param:mark'],
    group: ['node', 'param:group'],
    as: ['node', 'param:as'],
  },
  secret: {
    form: ['node', 'tools.bitsmixer.nodes.secret.form'],
    show: ['node', 'tools.bitsmixer.nodes.secret.show'],
    change: ['menu', 'tools.bitsmixer.nodes.secret.change'],
    forget: ['menu', 'tools.bitsmixer.nodes.secret.forget'],
    onDevice: ['menu', 'tools.bitsmixer.nodes.secret.device.keep'],
    inDocument: ['menu', 'tools.bitsmixer.nodes.secret.document.keep'],
    takeOut: ['menu', 'tools.bitsmixer.nodes.secret.document.take'],
    password: ['menu', 'tools.bitsmixer.nodes.secret.document.changePassword'],
    env: ['menu', 'tools.bitsmixer.nodes.secret.env.take'],
  },
  variables: {
    environment: ['node', 'tools.bitsmixer.nodes.variables.environment'],
    newEnvironment: ['menu', 'tools.bitsmixer.nodes.variables.newEnvironment'],
    always: ['menu', 'tools.bitsmixer.nodes.variables.always'],
    useSecret: ['menu', 'tools.bitsmixer.nodes.variables.useSecret'],
    usePlain: ['menu', 'tools.bitsmixer.nodes.variables.usePlain'],
    rename: ['menu', 'tools.bitsmixer.nodes.variables.renameGroup'],
    edit: ['menu', 'tools.bitsmixer.sidebar.edit'],
    delete: ['menu', 'tools.bitsmixer.nodes.variables.deleteGroup'],
  },
  reroute: {
    delete: ['menu', 'tools.bitsmixer.nodes.reroute.delete'],
  },
  'monitor.hex': {
    goTo: ['bar', 'tools.bitsmixer.nodes.hex.goTo'],
    start: ['bar', 'tools.bitsmixer.nodes.hex.start'],
    end: ['bar', 'tools.bitsmixer.nodes.hex.end'],
    copy: ['bar', 'tools.bitsmixer.nodes.text.copy'],
    ...VIEW,
  },
  'monitor.text': {
    encoding: ['bar', 'tools.bitsmixer.nodes.report.options.encoding'],
    goTo: ['bar', 'tools.bitsmixer.nodes.text.goTo'],
    start: ['bar', 'tools.bitsmixer.nodes.text.start'],
    end: ['bar', 'tools.bitsmixer.nodes.text.end'],
    copy: ['bar', 'tools.bitsmixer.nodes.text.copy'],
    ...VIEW,
  },
  'monitor.tree': {
    query: ['bar', 'tools.bitsmixer.nodes.tree.queryAction'],
    copyPath: ['node', 'tools.bitsmixer.nodes.tree.copyPath'],
    pins: ['node', 'tools.bitsmixer.nodes.tree.pins.title'],
    rowActions: ['node', 'tools.bitsmixer.nodes.tree.reader.actions'],
    copy: ['bar', 'tools.bitsmixer.nodes.text.copy'],
    ...VIEW,
  },
  'monitor.entropy': {
    entropy: ['bar', 'tools.bitsmixer.nodes.entropy.modes.entropy'],
    frequency: ['bar', 'tools.bitsmixer.nodes.entropy.modes.frequency'],
    block: ['bar', 'tools.bitsmixer.nodes.entropy.blockSize'],
    ...VIEW,
  },
  'monitor.image': {
    channels: ['bar', 'tools.bitsmixer.nodes.image.channels'],
    showPixels: ['bar', 'tools.bitsmixer.nodes.image.showPixels'],
    fit: ['bar', 'tools.bitsmixer.nodes.image.fit'],
    zoomOut: ['bar', 'tools.bitsmixer.nodes.image.zoomOut'],
    zoomIn: ['bar', 'tools.bitsmixer.nodes.image.zoomIn'],
    copy: ['bar', 'tools.bitsmixer.nodes.image.copy'],
    copyText: ['menu', 'tools.bitsmixer.nodes.image.copyText'],
    ...VIEW,
  },
  'monitor.check': {
    add: ['node', 'tools.bitsmixer.nodes.check.add'],
    more: ['node', 'tools.bitsmixer.nodes.check.menu.open'],
    ...VIEW,
  },
  'monitor.diff': {
    lines: ['bar', 'tools.bitsmixer.nodes.diff.modes.lines'],
    bytes: ['bar', 'tools.bitsmixer.nodes.diff.modes.bytes'],
    previous: ['bar', 'tools.bitsmixer.nodes.diff.previous'],
    next: ['bar', 'tools.bitsmixer.nodes.diff.next'],
    ignoreWhitespace: ['options', 'tools.bitsmixer.nodes.diff.ignoreWhitespace'],
    ignoreCase: ['options', 'tools.bitsmixer.nodes.diff.ignoreCase'],
    compareLineEndings: ['options', 'tools.bitsmixer.nodes.diff.compareLineEndings'],
    copy: ['bar', 'tools.bitsmixer.nodes.text.copy'],
    ...VIEW,
  },
  'monitor.report': {
    edit: ['bar', 'tools.bitsmixer.nodes.report.modes.edit'],
    split: ['bar', 'tools.bitsmixer.nodes.report.modes.split'],
    preview: ['bar', 'tools.bitsmixer.nodes.report.modes.preview'],
    syntax: ['bar', 'tools.bitsmixer.nodes.report.syntax'],
    insert: ['node', 'tools.bitsmixer.nodes.report.insert'],
    images: ['bar', 'tools.bitsmixer.nodes.report.images'],
    show: ['menu', 'tools.bitsmixer.sidebar.show'],
    copy: ['bar', 'tools.bitsmixer.nodes.text.copy'],
    ...VIEW,
  },
  'monitor.save': {
    choose: ['node', 'tools.bitsmixer.nodes.save.choose'],
    write: ['node', 'tools.bitsmixer.nodes.save.write'],
    adopt: ['node', 'tools.bitsmixer.nodes.save.adopt'],
    another: ['menu', 'tools.bitsmixer.nodes.save.chooseAnother'],
    forget: ['menu', 'tools.bitsmixer.nodes.save.forget'],
  },
  chainInput: {
    default: ['node', 'tools.bitsmixer.chainEdit.port.default'],
    test: ['node', 'tools.bitsmixer.chainEdit.port.test'],
  },
  chainOutput: {},
  tree: {
    addChild: ['node', 'tools.bitsmixer.nodes.treeBuilder.addChild'],
    addSibling: ['node', 'tools.bitsmixer.nodes.treeBuilder.addSibling'],
    kind: ['node', 'tools.bitsmixer.nodes.treeBuilder.kind'],
    bytes: ['node', 'tools.bitsmixer.nodes.treeBuilder.bytes.hint'],
    missing: ['node', 'tools.bitsmixer.nodes.treeBuilder.missing.hint'],
    perItem: ['node', 'tools.bitsmixer.nodes.treeBuilder.perItem'],
    paste: ['menu', 'tools.bitsmixer.nodes.treeBuilder.paste.title'],
  },
} as const satisfies Record<EntryKind, Record<string, Control>>;
