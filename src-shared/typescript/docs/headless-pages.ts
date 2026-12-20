/** The command and tool lists, from the declarations their programs expose */
import { docAddress, type DocLanguage } from './address';
import { heading, opTextRun, plainText, type Block, type Inline } from './body';
import { COMMANDS } from '../headless/commands';
import { COMMON_OPTIONS, type Command } from '../headless/commands/command';
import { argumentEntries, exitEntries, optionEntries, usage } from '../headless/commands/help';
import { say, speakToAgents } from '../headless/texts';
import type { JsonSchema } from '../mcp/arguments';
import { AppSession } from '../mcp/app/session';
import { appServerTools } from '../mcp/app/tools';
import type { McpTool } from '../mcp/tool';
import { MCP_TOOLS } from '../mcp/tools';
import type { ListPage, Trail } from './reference';

interface ListTexts {
  title: string;
  line: string;
}

export interface HeadlessPageTexts {
  cli: ListTexts;
  mcp: ListTexts;
  seeAlso: string;
  name: string;
  description: string;
  type: string;
  commonOptions: string;
  arguments: string;
  returns: string;
  required: string;
  noArguments: string;
  bothServers: string;
  appServer: string;
  fileServer: string;
  appOnly: string;
  fileOnly: string;
  either: string;
  any: string;
}

const code = (text: string): Inline => ({ kind: 'code', children: [text] });
const paragraph = (children: Inline[]): Block => ({ kind: 'paragraph', children });
const codeBlock = (text: string): Block => ({ kind: 'code', text });
const label = (text: string): Block => paragraph([{ kind: 'strong', children: [text] }]);

function cliBlocks(command: Command, texts: HeadlessPageTexts): Block[] {
  const table = (title: string, entries: [string, string][]): Block[] =>
    entries.length
      ? [
          label(title.replace(/:$/, '')),
          {
            kind: 'table',
            head: [[texts.name], [texts.description]],
            rows: entries.map(([name, text]) => [[code(name)], opTextRun(text)]),
          },
        ]
      : [];
  return [
    heading(command.name, `${say('cli.program')} ${command.name}`),
    paragraph([`${say(command.summary)}.`]),
    codeBlock(usage(command)),
    ...table(say('cli.help.argumentsTitle'), argumentEntries(command)),
    ...table(say('cli.help.optionsTitle'), optionEntries(command.options)),
    ...command.notes.map(note => paragraph(opTextRun(say(note)))),
    ...(command.examples.length ? [label(say('cli.help.examplesTitle').replace(/:$/, ''))] : []),
    ...command.examples.flatMap(({ line, help }) => [
      paragraph([say(help)]),
      codeBlock(`${say('cli.program')} ${line}`),
    ]),
    ...table(say('cli.help.exitCodesTitle'), exitEntries(command)),
  ];
}

function schemaType(schema: JsonSchema, texts: HeadlessPageTexts): string {
  if (schema.anyOf) return schema.anyOf.map(one => schemaType(one, texts)).join(texts.either);
  if (schema.items) return `[${schemaType(schema.items, texts)}]`;
  if (schema.enum) return schema.enum.map(value => JSON.stringify(value)).join(texts.either);
  if (schema.properties || typeof schema.additionalProperties === 'object') {
    const fields = Object.entries(schema.properties ?? {}).map(
      ([name, item]) =>
        `${name}${schema.required?.includes(name) ? '' : '?'}: ${schemaType(item, texts)}`
    );
    if (typeof schema.additionalProperties === 'object')
      fields.push(`[key]: ${schemaType(schema.additionalProperties, texts)}`);
    return `{ ${fields.join(', ')} }`;
  }
  return schema.type ?? texts.any;
}

function schemaBlock(
  schema: JsonSchema,
  title: string,
  input: boolean,
  texts: HeadlessPageTexts
): Block[] {
  const fields = Object.entries(schema.properties ?? {});
  if (!fields.length && input && schema.additionalProperties === false)
    return [label(title), paragraph([texts.noArguments])];
  if (!fields.length) return [label(title), paragraph([code(schemaType(schema, texts))])];
  return [
    label(title),
    {
      kind: 'table',
      head: [[texts.name], [texts.type], ...(input ? [[texts.description]] : [])],
      rows: fields.map(([name, field]) => [
        [code(name), ...(schema.required?.includes(name) ? [` (${texts.required})`] : [])],
        [code(schemaType(field, texts))],
        ...(input ? [opTextRun(field.description ?? '')] : []),
      ]),
    },
  ];
}

function toolData(tool: McpTool) {
  return {
    description: say(tool.description),
    input: tool.inputSchema(),
    output: tool.outputSchema(),
  };
}

function mcpBlocks(texts: HeadlessPageTexts): Block[] {
  const appTools = appServerTools(new AppSession());
  const capture = (tools: readonly McpTool[]) =>
    new Map(tools.map(tool => [tool.name, toolData(tool)]));
  const [files, app] = (() => {
    try {
      speakToAgents('files');
      const files = capture(MCP_TOOLS);
      speakToAgents('app');
      return [files, capture(appTools)];
    } finally {
      speakToAgents(null);
    }
  })();
  return [...new Set([...files.keys(), ...app.keys()])].flatMap(name => {
    const fileTool = files.get(name);
    const appTool = app.get(name);
    const variants =
      fileTool && appTool && JSON.stringify(fileTool) === JSON.stringify(appTool)
        ? [{ server: texts.bothServers, tool: fileTool }]
        : [
            ...(fileTool
              ? [{ server: appTool ? texts.fileServer : texts.fileOnly, tool: fileTool }]
              : []),
            ...(appTool
              ? [{ server: fileTool ? texts.appServer : texts.appOnly, tool: appTool }]
              : []),
          ];
    return [
      heading(name, name),
      ...variants.flatMap(({ server, tool }) => [
        label(server),
        paragraph(opTextRun(tool.description)),
        ...schemaBlock(tool.input, texts.arguments, true, texts),
        ...schemaBlock(tool.output, texts.returns, false, texts),
      ]),
    ];
  });
}

export function headlessPages(
  language: DocLanguage,
  texts: HeadlessPageTexts,
  trail: Trail
): ListPage[] {
  const cli = docAddress(language, 'reference', 'cli');
  const mcp = docAddress(language, 'reference', 'mcp');
  const related = (title: string, href: string) =>
    paragraph([`${texts.seeAlso} `, { kind: 'link', href, children: [title] }, '.']);
  const page = (address: string, list: ListTexts, body: Block[]): ListPage => ({
    line: list.line,
    page: {
      address,
      kind: 'list',
      section: 'app',
      title: list.title,
      description: [list.line],
      search: { aliases: [], words: [] },
      trail,
      body,
    },
    search: body.flatMap(block =>
      block.kind === 'heading' && block.id !== 'common-options'
        ? [
            {
              title: plainText(block.children),
              address: `${address}#${block.id}`,
              place: list.title,
              aliases: [],
              words: [],
            },
          ]
        : []
    ),
  });
  return [
    page(cli, texts.cli, [
      related(texts.mcp.title, mcp),
      codeBlock(usage()),
      heading('common-options', texts.commonOptions),
      {
        kind: 'table',
        head: [[texts.name], [texts.description]],
        rows: optionEntries(COMMON_OPTIONS).map(([name, text]) => [[code(name)], opTextRun(text)]),
      },
      ...COMMANDS.flatMap(command => cliBlocks(command, texts)),
    ]),
    page(mcp, texts.mcp, [related(texts.cli.title, cli), ...mcpBlocks(texts)]),
  ];
}
