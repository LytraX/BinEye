/** The tools that read what BinEye has, and need no file: `find_ops`, `describe_op`, `read_guide` */
import {
  catalogIds,
  catalogRanked,
  referencePage,
  toolOf,
  type ReferencePage,
} from '../../headless/catalog';
import { nearestOnes } from '../../headless/nearest';
import { say } from '../../headless/texts';
import { TOOLS, type Tool } from '../../domain/tools';
import { TEMPLATE_OP, templatePortId } from '../../tools/bitsmixer/projection/template';
import type { JsonSchema } from '../arguments';
import { isBmKind } from '../bitsmixer-edits';
import { ToolRefusal, type McpTool } from '../tool';
import { wordsTypePage } from '../words-nodes';

/** Found by `find_ops` at most, unless a call asks for fewer */
const FOUND_MOST = 20;

const VERSION: JsonSchema = { type: 'integer', enum: [1] };

const string = (description: string): JsonSchema => ({ type: 'string', description });

const TOOL: JsonSchema = { type: 'string', enum: TOOLS };

const toolGiven = ({ tool }: Record<string, unknown>) => tool as Tool | undefined;

const ITEM: JsonSchema = {
  type: 'object',
  properties: {
    tool: TOOL,
    kind: { type: 'string', enum: ['op', 'node', 'chain'] },
    id: { type: 'string' },
    name: { type: 'string' },
    category: { type: 'string' },
    line: { type: 'string' },
    matched: { type: 'array', items: { type: 'string' } },
  },
  required: ['tool', 'kind', 'id', 'name', 'line'],
};

const ERROR: JsonSchema = {
  type: 'object',
  properties: { key: { type: 'string' }, text: { type: 'string' } },
};

export const findOps: McpTool = {
  name: 'find_ops',
  title: 'mcp.tools.find_ops.title',
  description: 'mcp.tools.find_ops.description',
  readOnly: true,
  destructive: false,
  inputSchema: () => ({
    type: 'object',
    properties: {
      words: string(say('mcp.tools.find_ops.words')),
      tool: { ...TOOL, description: say('mcp.tools.find_ops.tool') },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: 100,
        default: FOUND_MOST,
        description: say('mcp.tools.find_ops.limit'),
      },
    },
    required: ['words'],
    additionalProperties: false,
  }),
  outputSchema: () => ({
    type: 'object',
    properties: {
      version: VERSION,
      found: { type: 'array', items: ITEM },
      more: { type: 'integer' },
      every: { type: 'boolean' },
      text: { type: 'string' },
      error: ERROR,
    },
  }),
  call(args) {
    const words = String(args.words);
    const limit = typeof args.limit === 'number' ? args.limit : FOUND_MOST;
    const { found, every } = catalogRanked(words, toolGiven(args), limit);
    return Promise.resolve({
      value: {
        version: 1,
        found: found.slice(0, limit),
        ...(found.length > limit ? { more: found.length - limit } : {}),
        ...(every ? {} : { every: false, text: say('mcp.tools.find_ops.partial') }),
      },
    });
  },
};

const FIELD: JsonSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    to: { type: 'string' },
    name: { type: 'string' },
    type: { type: 'string' },
    text: { type: 'string' },
    values: {
      type: 'array',
      items: {
        type: 'object',
        // A setting's own value is what its id is: text, a number, true or false
        properties: { id: {}, name: { type: 'string' } },
      },
    },
    takes: { type: 'string' },
    facts: { type: 'object', additionalProperties: { type: 'string' } },
  },
};

/** A Template's page lists the engine's ports, slot1 to slot256; a wire names the slot itself */
const asSlot = (field: PageField): PageField =>
  field.key?.to === undefined
    ? field
    : { ...field, key: { ...field.key, id: templatePortId('NAME'), to: undefined } };

type PageField = NonNullable<ReferencePage['sections'][number]['fields']>[number];

/** A field of a page with the ids the edits take beside the names the page shows */
function withIds(
  { key, values, ...field }: PageField,
  takes?: ReadonlyMap<string, string>
): Record<string, unknown> {
  const taken = key && takes?.get(key.id);
  return {
    ...(key ? { id: key.id, ...(key.to === undefined ? {} : { to: key.to }) } : {}),
    ...field,
    ...(values
      ? {
          values: values.map((name, i) => ({
            ...(key?.values ? { id: key.values[i] } : {}),
            name,
          })),
        }
      : {}),
    ...(taken ? { takes: taken } : {}),
  };
}

export const describeOp: McpTool = {
  name: 'describe_op',
  title: 'mcp.tools.describe_op.title',
  description: 'mcp.tools.describe_op.description',
  readOnly: true,
  destructive: false,
  inputSchema: () => ({
    type: 'object',
    properties: {
      id: string(say('mcp.tools.describe_op.id')),
      tool: { ...TOOL, description: say('mcp.tools.describe_op.tool') },
    },
    required: ['id'],
    additionalProperties: false,
  }),
  outputSchema: () => ({
    type: 'object',
    properties: {
      version: VERSION,
      tool: TOOL,
      id: { type: 'string' },
      kind: { type: 'string', enum: ['op', 'node'] },
      name: { type: 'string' },
      line: { type: 'string' },
      names: { type: 'array', items: { type: 'string' } },
      add_node: { type: 'object' },
      text: { type: 'string' },
      sections: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            fields: { type: 'array', items: FIELD },
            text: { type: 'string' },
          },
        },
      },
      error: ERROR,
    },
  }),
  call(args) {
    const id = String(args.id);
    const asked = toolGiven(args);
    const page = referencePage(id, asked);
    if (!page) {
      const near = nearestOnes(id, [...new Set(catalogIds())], 5);
      throw new ToolRefusal({
        key: 'mcp.tools.describe_op.unknown',
        text: [
          say('mcp.tools.describe_op.unknown', { id }),
          ...(near.length
            ? [say('mcp.tools.describe_op.nearest', { nearest: near.join(', ') })]
            : []),
        ].join(' '),
      });
    }
    const tool = toolOf(page);
    const words = tool === 'words' ? wordsTypePage(page.id ?? id) : null;
    const type = page.kind === 'node' ? id : page.id;
    const add = words ? words.add : page.kind === 'node' && !isBmKind(id) ? null : { type };
    const others = !asked && !words && catalogIds('words').includes(id);
    return Promise.resolve({
      value: {
        version: 1,
        tool,
        id: page.id ?? id,
        kind: page.kind === 'node' ? 'node' : 'op',
        name: page.title,
        line: page.line,
        names: page.names,
        ...(add ? { add_node: add } : {}),
        ...(others ? { text: say('mcp.tools.describe_op.both', { id }) } : {}),
        sections: page.sections.map(({ fields, ...section }) => ({
          ...section,
          ...(fields
            ? {
                fields: (page.id === TEMPLATE_OP ? fields.map(asSlot) : fields).map(field =>
                  withIds(field, words?.takes)
                ),
              }
            : {}),
        })),
      },
    });
  },
};

/** A guide of the documentation (scripts/docs/reference.ts, `GuideText`) */
interface Guide {
  address: string;
  title: string;
  line: string;
  text: string;
}

function guides(): Guide[] {
  const text = bineyeHost.resource('guides.json');
  if (text === null) throw new Error('the program has no guides.json');
  return JSON.parse(text) as Guide[];
}

/** The part of a guide's address that names it: what follows the documentation's language */
const guideId = ({ address }: Guide) => address.replace(/^\/help\/[a-z]+\//, '');

export const readGuide: McpTool = {
  name: 'read_guide',
  title: 'mcp.tools.read_guide.title',
  description: 'mcp.tools.read_guide.description',
  readOnly: true,
  destructive: false,
  inputSchema: () => ({
    type: 'object',
    properties: { guide: string(say('mcp.tools.read_guide.guide')) },
    additionalProperties: false,
  }),
  outputSchema: () => ({
    type: 'object',
    properties: {
      version: VERSION,
      guides: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            guide: { type: 'string' },
            title: { type: 'string' },
            line: { type: 'string' },
          },
        },
      },
      guide: { type: 'string' },
      title: { type: 'string' },
      text: { type: 'string' },
      error: ERROR,
    },
  }),
  call(args) {
    const all = guides();
    if (typeof args.guide !== 'string')
      return Promise.resolve({
        value: {
          version: 1,
          guides: all.map(one => ({ guide: guideId(one), title: one.title, line: one.line })),
        },
      });
    const wanted = args.guide.replace(/^\/+|\/+$/g, '');
    const found = all.find(one => guideId(one) === wanted || one.address === args.guide);
    if (!found)
      throw new ToolRefusal({
        key: 'mcp.tools.read_guide.unknown',
        text: say('mcp.tools.read_guide.unknown', { guide: wanted }),
      });
    return Promise.resolve({
      value: { version: 1, guide: guideId(found), title: found.title, text: found.text },
    });
  },
};
