/**
 * BitsMixer's nodes that aren't ops, as data: what each is called, what else finds it, its group in
 * the picker, its ports and its page in the documentation. The picker reads it (use-entries.ts), so
 * do the documentation's build and a node's menu; no component and no React is behind it. A kind of
 * node without an entry doesn't compile.
 */
import type { TranslationKey } from '@shared/i18n/keys';
import type { BmNodeKind } from './projection/sheet';
import { CHECK_FAILURES, CHECK_PASSED } from './projection/check';
import {
  DIFF_A,
  DIFF_B,
  DIFF_CHANGES,
  DIFF_PATCH,
  DIFF_SAME,
  FILE_OUT,
  COUNTS_TYPE,
  MONITOR_IN,
} from './projection/sheet';
import { REPORT_HTML } from './projection/report-markdown';
import type { CATEGORIES } from './op-spec';

/** What gives a node its colour: an op category, or the inputs', the requests', the views' or a chain's */
export type NodeCategory = (typeof CATEGORIES)[number] | 'input' | 'request' | 'monitor' | 'chain';

/** The kinds with an entry of their own: an op and a chain have theirs from their definitions */
export type EntryKind = Exclude<BmNodeKind, 'op' | 'chain' | 'opaque'>;

export interface NodeEntryPort {
  id: string;
  /** The type its glyph shows */
  type: string;
  /** Every type it takes, when that's more than the one shown */
  takes?: readonly string[];
  /** Its name on the node, when it's one of several on its side or says what it gives */
  nameKey?: TranslationKey;
  /** The name is written as it is, not as the start of a sentence */
  verbatim?: boolean;
}

export interface NodeEntry {
  titleKey: TranslationKey;
  descriptionKey: TranslationKey;
  aliases: readonly string[];
  /** Its group in the picker */
  group: 'inputs' | 'requests' | 'wiring' | 'monitors' | 'record';
  /** By which it has its colour */
  category: NodeCategory;
  inputs: readonly NodeEntryPort[];
  outputs: readonly NodeEntryPort[];
  /** Where the picker offers it: everywhere, unless this says so */
  only?: 'sheet' | 'definition';
  /** Its page in the documentation, the last part of its address */
  page: string;
}

/** The part of BitsMixer's reference with their pages */
export const NODE_PAGES = 'nodes';

const bytesOut: NodeEntryPort = { id: FILE_OUT, type: 'bytes' };

/** In the order the picker lists them */
export const NODE_ENTRIES: Record<EntryKind, NodeEntry> = {
  file: {
    titleKey: 'tools.bitsmixer.nodes.file.title',
    descriptionKey: 'tools.bitsmixer.nodes.file.description',
    aliases: ['input', 'open', 'load', 'source'],
    group: 'inputs',
    category: 'input',
    inputs: [],
    outputs: [bytesOut],
    // A definition holds no file: it would be the document's
    only: 'sheet',
    page: 'file',
  },
  input: {
    titleKey: 'tools.bitsmixer.nodes.input.title',
    descriptionKey: 'tools.bitsmixer.nodes.input.description',
    aliases: ['bytes', 'text', 'type', 'paste', 'value', 'key', 'iv'],
    group: 'inputs',
    category: 'input',
    inputs: [],
    outputs: [bytesOut],
    page: 'input',
  },
  'input.number': {
    titleKey: 'tools.bitsmixer.nodes.numberInput.title',
    descriptionKey: 'tools.bitsmixer.nodes.numberInput.description',
    aliases: ['number', 'integer', 'float', 'constant', 'value', 'typed number', 'int'],
    group: 'inputs',
    category: 'input',
    inputs: [],
    outputs: [{ id: FILE_OUT, type: 'number' }],
    page: 'number',
  },
  'input.list': {
    titleKey: 'tools.bitsmixer.nodes.listInput.title',
    descriptionKey: 'tools.bitsmixer.nodes.listInput.description',
    aliases: ['list', 'items', 'array', 'lines', 'values', 'paste list'],
    group: 'inputs',
    category: 'input',
    inputs: [],
    outputs: [{ id: FILE_OUT, type: 'list<text>' }],
    page: 'list',
  },
  secret: {
    titleKey: 'tools.bitsmixer.nodes.secret.title',
    descriptionKey: 'tools.bitsmixer.nodes.secret.description',
    aliases: ['password', 'key', 'token', 'api key', 'hidden', 'credential', 'passphrase'],
    group: 'inputs',
    category: 'input',
    inputs: [],
    outputs: [{ id: FILE_OUT, type: 'text' }],
    // Its value is the document's, as a file is
    only: 'sheet',
    page: 'secret',
  },
  variables: {
    titleKey: 'tools.bitsmixer.nodes.variables.title',
    descriptionKey: 'tools.bitsmixer.nodes.variables.description',
    aliases: [
      'variable',
      'environment',
      'environments',
      'settings',
      'names',
      'environments',
      'server',
      'host',
      'base url',
    ],
    group: 'inputs',
    category: 'input',
    inputs: [],
    outputs: [{ id: 'variable', type: 'text' }],
    // They are the document's, as a secret is
    only: 'sheet',
    page: 'variables',
  },
  'request.http': {
    titleKey: 'tools.bitsmixer.nodes.request.title',
    descriptionKey: 'tools.bitsmixer.nodes.request.description',
    aliases: [
      'request',
      'http',
      'https',
      'rest',
      'api',
      'url',
      'fetch',
      'curl',
      'get',
      'post',
      'web',
      'download',
    ],
    group: 'requests',
    category: 'request',
    inputs: [
      { id: 'address', type: 'text', nameKey: 'tools.bitsmixer.nodes.request.inputs.address' },
      {
        id: 'parameters',
        type: 'record',
        nameKey: 'tools.bitsmixer.nodes.request.inputs.parameters',
      },
      { id: 'headers', type: 'record', nameKey: 'tools.bitsmixer.nodes.request.inputs.headers' },
      { id: 'cookies', type: 'text', nameKey: 'tools.bitsmixer.nodes.request.inputs.cookies' },
      { id: 'fields', type: 'record', nameKey: 'tools.bitsmixer.nodes.request.inputs.fields' },
      { id: 'body', type: 'bytes', nameKey: 'tools.bitsmixer.nodes.request.inputs.body' },
    ],
    outputs: [
      { id: FILE_OUT, type: 'bytes', nameKey: 'tools.bitsmixer.nodes.request.outputs.out' },
      { id: 'status', type: 'number', nameKey: 'tools.bitsmixer.nodes.request.outputs.status' },
      {
        id: 'replyHeaders',
        type: 'record',
        nameKey: 'tools.bitsmixer.nodes.request.outputs.replyHeaders',
      },
      {
        id: 'replyCookies',
        type: 'text',
        nameKey: 'tools.bitsmixer.nodes.request.outputs.replyCookies',
      },
      { id: 'reply', type: 'record', nameKey: 'tools.bitsmixer.nodes.request.outputs.reply' },
      { id: 'raw', type: 'bytes', nameKey: 'tools.bitsmixer.nodes.request.outputs.raw' },
      {
        id: 'redirects',
        type: 'list<bytes>',
        nameKey: 'tools.bitsmixer.nodes.request.outputs.redirects',
      },
    ],
    // What it sends and when is the user's, at the sheet
    only: 'sheet',
    page: 'http-request',
  },
  reroute: {
    titleKey: 'tools.bitsmixer.nodes.reroute.title',
    descriptionKey: 'tools.bitsmixer.nodes.reroute.description',
    aliases: ['junction', 'dot', 'bend', 'split wire', 'fan out', 'turn'],
    group: 'wiring',
    category: 'input',
    inputs: [{ id: MONITOR_IN, type: 'any' }],
    outputs: [{ id: FILE_OUT, type: 'any' }],
    page: 'reroute',
  },
  // A view takes any value; its port's shape is what it shows, as on its node
  'monitor.hex': {
    titleKey: 'tools.bitsmixer.nodes.hex.title',
    descriptionKey: 'tools.bitsmixer.nodes.hex.description',
    aliases: ['monitor', 'view', 'dump', 'hexdump'],
    group: 'monitors',
    category: 'monitor',
    inputs: [{ id: MONITOR_IN, type: 'bytes', takes: ['any'] }],
    outputs: [],
    page: 'hex-view',
  },
  'monitor.text': {
    titleKey: 'tools.bitsmixer.nodes.text.title',
    descriptionKey: 'tools.bitsmixer.nodes.text.description',
    aliases: ['monitor', 'view', 'text', 'lines', 'cat', 'less', 'decode'],
    group: 'monitors',
    category: 'monitor',
    inputs: [{ id: MONITOR_IN, type: 'text', takes: ['any'] }],
    outputs: [],
    page: 'text-view',
  },
  'monitor.tree': {
    titleKey: 'tools.bitsmixer.nodes.tree.title',
    descriptionKey: 'tools.bitsmixer.nodes.tree.description',
    aliases: ['monitor', 'view', 'tree', 'json', 'record', 'pin', 'select', 'path'],
    group: 'monitors',
    category: 'monitor',
    inputs: [{ id: MONITOR_IN, type: 'record', takes: ['record', 'list'] }],
    outputs: [],
    page: 'tree-view',
  },
  'monitor.entropy': {
    titleKey: 'tools.bitsmixer.nodes.entropy.title',
    descriptionKey: 'tools.bitsmixer.nodes.entropy.description',
    aliases: [
      'entropy',
      'byte frequency',
      'histogram',
      'graph',
      'packed',
      'encrypted',
      'compressed',
      'forensics',
      'malware',
    ],
    group: 'monitors',
    category: 'monitor',
    inputs: [{ id: MONITOR_IN, type: 'bytes', takes: ['bytes', COUNTS_TYPE] }],
    outputs: [],
    page: 'entropy-view',
  },
  'monitor.image': {
    titleKey: 'tools.bitsmixer.nodes.image.title',
    descriptionKey: 'tools.bitsmixer.nodes.image.description',
    aliases: [
      'image',
      'picture',
      'png',
      'jpeg',
      'jpg',
      'gif',
      'webp',
      'bmp',
      'ico',
      'icon',
      'svg',
      'qr',
      'preview',
    ],
    group: 'monitors',
    category: 'monitor',
    inputs: [{ id: MONITOR_IN, type: 'bytes' }],
    outputs: [],
    page: 'image-view',
  },
  'monitor.check': {
    titleKey: 'tools.bitsmixer.nodes.check.title',
    descriptionKey: 'tools.bitsmixer.nodes.check.description',
    aliases: ['check', 'assert', 'validate', 'test', 'verify', 'expect', 'rules', 'passed'],
    group: 'monitors',
    category: 'monitor',
    // The first letter: the node has one more port for each value wired
    inputs: [{ id: 'a', type: 'any' }],
    outputs: [
      {
        id: CHECK_PASSED,
        type: 'bool',
        nameKey: 'tools.bitsmixer.nodes.check.outputs.passed',
      },
      {
        id: CHECK_FAILURES,
        type: 'number',
        nameKey: 'tools.bitsmixer.nodes.check.outputs.failures',
      },
    ],
    page: 'check',
  },
  'monitor.diff': {
    titleKey: 'tools.bitsmixer.nodes.diff.title',
    descriptionKey: 'tools.bitsmixer.nodes.diff.description',
    aliases: ['diff', 'compare', 'difference', 'changes', 'delta', 'patch', 'same', 'equal'],
    group: 'monitors',
    category: 'monitor',
    inputs: [
      { id: DIFF_A, type: 'any', nameKey: 'tools.bitsmixer.nodes.diff.inputs.a' },
      { id: DIFF_B, type: 'any', nameKey: 'tools.bitsmixer.nodes.diff.inputs.b' },
    ],
    outputs: [
      { id: DIFF_SAME, type: 'bool', nameKey: 'tools.bitsmixer.nodes.diff.outputs.same' },
      { id: DIFF_CHANGES, type: 'number', nameKey: 'tools.bitsmixer.nodes.diff.outputs.changes' },
      { id: DIFF_PATCH, type: 'text', nameKey: 'tools.bitsmixer.nodes.diff.outputs.patch' },
    ],
    page: 'diff',
  },
  'monitor.report': {
    titleKey: 'tools.bitsmixer.nodes.report.title',
    descriptionKey: 'tools.bitsmixer.nodes.report.description',
    aliases: ['markdown', 'report', 'document', 'slots', 'html'],
    group: 'monitors',
    category: 'monitor',
    inputs: [],
    outputs: [
      {
        id: REPORT_HTML,
        type: 'text',
        nameKey: 'tools.bitsmixer.nodes.report.outputs.html',
        verbatim: true,
      },
    ],
    page: 'report',
  },
  'monitor.save': {
    titleKey: 'tools.bitsmixer.nodes.save.title',
    descriptionKey: 'tools.bitsmixer.nodes.save.description',
    aliases: ['save', 'write', 'file', 'export'],
    group: 'monitors',
    category: 'monitor',
    inputs: [{ id: MONITOR_IN, type: 'bytes' }],
    outputs: [],
    only: 'sheet',
    page: 'save-to-file',
  },
  chainInput: {
    titleKey: 'tools.bitsmixer.chainEdit.port.input',
    descriptionKey: 'tools.bitsmixer.chainEdit.port.inputDescription',
    aliases: ['port', 'parameter', 'argument', 'chain', 'in'],
    group: 'inputs',
    category: 'chain',
    inputs: [],
    outputs: [bytesOut],
    only: 'definition',
    page: 'chain-input',
  },
  chainOutput: {
    titleKey: 'tools.bitsmixer.chainEdit.port.output',
    descriptionKey: 'tools.bitsmixer.chainEdit.port.outputDescription',
    aliases: ['port', 'result', 'return', 'chain', 'out'],
    group: 'inputs',
    category: 'chain',
    inputs: [{ id: MONITOR_IN, type: 'bytes' }],
    outputs: [],
    only: 'definition',
    page: 'chain-output',
  },
  tree: {
    titleKey: 'tools.bitsmixer.nodes.treeBuilder.title',
    descriptionKey: 'tools.bitsmixer.nodes.treeBuilder.description',
    aliases: ['json', 'record', 'object', 'array', 'build record', 'compose'],
    group: 'record',
    category: 'record',
    inputs: [],
    outputs: [{ id: FILE_OUT, type: 'record' }],
    page: 'tree',
  },
};
