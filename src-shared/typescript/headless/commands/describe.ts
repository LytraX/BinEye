/** `describe`: what a document takes and gives, in the names `run` takes */
import type {
  DocumentInput,
  DocumentOutput,
  GraphVariables,
  OpenDocument,
  SavedValue,
} from '../document';
import { baseName } from '../../utils/path';
import { formatSize } from '../../utils/format-size';
import { nameOf, type PlaceName } from '../names';
import { idOf, printJson, type NamedNode, type Warned } from '../output';
import { print } from '../print';
import { say } from '../texts';
import { damageWarnings, tellWarnings, warned } from '../warnings';
import type { Command, Given } from './command';
import { DOCUMENT, FORMAT, openedOr } from './common';
import { describedSecrets, type DescribedSecrets } from './described-secrets';
import { EXIT } from './exit-codes';

interface Described extends PlaceName, NamedNode {
  type?: string;
  /** What the app calls it */
  title: string;
}

interface DescribedInput extends Described {
  value?: SavedValue | null;
}

interface DescribedNotRun extends Described {
  kind: string;
  needs?: string;
  text: string;
}

export interface Description extends Warned {
  version: 1;
  document: string;
  inputs: DescribedInput[];
  outputs: Described[];
  /** The Checks, which `--checks` runs and `--out` gives like an output */
  checks: Described[];
  notRun: DescribedNotRun[];
  /** The document's variables, their values only when asked for */
  variables?: GraphVariables;
}

/** The named ones first, in the document's order */
function namedFirst<T extends Described>(places: readonly T[]): T[] {
  return [...places.filter(({ by }) => by === 'name'), ...places.filter(({ by }) => by === 'id')];
}

function describedPlace(
  place: DocumentInput | DocumentOutput,
  all: readonly (DocumentInput | DocumentOutput)[]
): Described {
  const { sheet, sheetId, name, id, port, type, title } = place;
  return {
    ...nameOf(place, all),
    sheet,
    sheetId,
    ...(name === undefined ? {} : { name }),
    id,
    ...(port === undefined ? {} : { port }),
    ...(type === undefined ? {} : { type }),
    title,
  };
}

const COLUMN_GAP = '  ';

/** Lines of columns, each as wide as its widest; `under` goes below its row */
function table(
  heads: readonly string[],
  rows: readonly { cells: readonly string[]; under?: readonly string[] }[]
): string[] {
  const widths = heads.map((head, i) =>
    Math.max(head.length, ...rows.map(({ cells }) => cells[i].length))
  );
  const line = (cells: readonly string[]) =>
    `  ${cells.map((cell, i) => cell.padEnd(widths[i])).join(COLUMN_GAP)}`.trimEnd();
  return [
    line(heads),
    ...rows.flatMap(({ cells, under = [] }) => [line(cells), ...under.map(u => `      ${u}`)]),
  ];
}

function savedText(value: SavedValue | null): string[] {
  if (value === null) return [say('cli.describe.valueNone')];
  const { text, form, file, size } = value;
  if (text === undefined) {
    if (file !== undefined) return [say('cli.describe.valueFile', { name: file })];
    return [
      size === undefined
        ? say('cli.describe.valueNone')
        : say('cli.describe.valueSize', { size: formatSize(size) }),
    ];
  }
  const [first, ...more] = text.split(/\r\n|[\r\n]/);
  const head =
    form === undefined
      ? say('cli.describe.value', { value: first })
      : say('cli.describe.valueForm', { form, value: first });
  return [head, ...more.map(line => `  ${line}`)];
}

/** A section for each way to name them: an id's form goes to another option */
function sections(
  places: readonly DescribedInput[],
  titles: { name: string; id: string },
  values: boolean
): string[][] {
  return (['name', 'id'] as const).flatMap(by => {
    const some = places.filter(place => place.by === by);
    if (!some.length) return [];
    const column = (key: 'name' | 'id' | 'type' | 'sheet' | 'kind') =>
      say(`cli.describe.columns.${key}`);
    // An id says its sheet and node by itself, but not in the sheet's own words
    const heads = [
      ...(by === 'name' ? [column('name')] : []),
      ...[column('id'), column('type'), column('sheet'), column('kind')],
    ];
    const rows = some.map(place => ({
      cells: [
        place.use,
        ...(by === 'name' ? [idOf(place)] : []),
        place.type ?? say('cli.describe.types.unknown'),
        place.sheet,
        place.title,
      ],
      under: values ? savedText(place.value ?? null) : [],
    }));
    return [[`${titles[by]}:`, ...table(heads, rows)]];
  });
}

function secretsSection({ secrets, notes }: DescribedSecrets): string[][] {
  if (!secrets.length) return [];
  const isKept = secrets.some(secret => secret.keptInDocument);
  const isOnDevice = secrets.some(secret => secret.onThisComputer);
  const isNamed = secrets.some(secret => secret.environments);
  const columns = [
    ...(['name', 'id', 'form', 'sheet'] as const),
    ...(isNamed ? (['environment'] as const) : []),
    ...(isKept || isOnDevice ? (['kept'] as const) : []),
  ];
  const heads = columns.map(key => say(`cli.describe.columns.${key}`));
  const rows = secrets.map(secret => {
    const { name, sheet = '', sheetId, id, environments = [], onThisComputer } = secret;
    const kept = [
      ...(secret.keptInDocument ? [say('cli.describe.inDocument')] : []),
      ...(onThisComputer ? [say('cli.describe.onThisComputer')] : []),
    ];
    const cells = {
      ...{ name, sheet, kept: kept.join(', ') },
      id: id === undefined || sheetId === undefined ? '' : idOf({ sheet, sheetId, id }),
      form: say(`tools.bitsmixer.nodes.secret.forms.${secret.form}`),
      environment: [...new Set(environments.map(one => `${one.group}: ${one.environment}`))].join(
        ', '
      ),
    };
    return {
      cells: columns.map(key => cells[key]),
      under: onThisComputer === 'notAllowed' ? [say('cli.describe.notAllowed', { name })] : [],
    };
  });
  const title = isOnDevice
    ? isKept
      ? 'cli.describe.secretsBoth'
      : 'cli.describe.secretsDevice'
    : isKept
      ? 'cli.describe.secretsKept'
      : 'cli.describe.secrets';
  return [[`${say(title)}:`, ...table(heads, rows), ...notes.map(({ text }) => `  ${text}`)]];
}

function variablesSection(found: GraphVariables | undefined, values: boolean): string[][] {
  if (!found) return [];
  const { groups, note } = found;
  const heads = (['name', 'inUse', 'environments', 'variables'] as const).map(key =>
    say(`cli.describe.columns.${key}`)
  );
  const names = (all: readonly { name: string }[]) => all.map(({ name }) => name).join(', ');
  const rows = groups.map(({ name, picked, environments, variables }) => {
    const used = environments.find(({ id }) => id === picked);
    const texts = variables.flatMap(variable => {
      const text = used?.values?.[variable.id];
      return typeof text === 'string' ? [`${variable.name} = ${text}`] : [];
    });
    return {
      cells: [name, used?.name ?? '', names(environments), names(variables)],
      under: values ? texts.flatMap(text => text.split(/\r\n|[\r\n]/)) : [],
    };
  });
  return [
    [
      `${say('cli.describe.variables')}:`,
      ...(rows.length ? table(heads, rows) : []),
      ...(note ? [`  ${note}`] : []),
    ],
  ];
}

function describedText(found: Description, values: boolean, secrets: DescribedSecrets): string {
  const { document, inputs, outputs, checks, notRun, variables } = found;
  const parts = [
    ...sections(
      inputs,
      { name: say('cli.describe.inputs'), id: say('cli.describe.inputsById') },
      values
    ),
    ...secretsSection(secrets),
    ...variablesSection(variables, values),
    ...sections(
      outputs,
      { name: say('cli.describe.outputs'), id: say('cli.describe.outputsById') },
      false
    ),
    ...(checks.length
      ? [
          [
            `${say('cli.describe.checks')}:`,
            ...checks.map(place => `  ${place.use}${place.by === 'id' ? '' : ` (${idOf(place)})`}`),
          ],
        ]
      : []),
    ...(notRun.length
      ? [
          [
            `${say('cli.describe.notRun')}:`,
            ...notRun.map(
              place =>
                `  ${place.use}${place.by === 'id' ? '' : ` (${idOf(place)})`}: ${place.text}`
            ),
          ],
        ]
      : []),
  ];
  if (!parts.length) parts.push([say('cli.describe.none')]);
  return `${[[document], ...parts].map(lines => lines.join('\n')).join('\n\n')}\n`;
}

function describedVariables(
  found: GraphVariables | undefined,
  values: boolean
): Pick<Description, 'variables'> {
  if (!found || values) return found ? { variables: found } : {};
  const groups = found.groups.map(group => ({
    ...group,
    environments: group.environments.map(({ id, name }) => ({ id, name })),
  }));
  return { variables: { ...found, groups } };
}

/** What a document takes and gives, as `describe --format json` prints it */
export function describeDocument(
  opened: OpenDocument,
  document: string,
  values: boolean
): Description {
  const { inputs, outputs } = opened;
  const runs: Described[] = [];
  const checks: Described[] = [];
  const notRun: DescribedNotRun[] = [];
  for (const output of outputs) {
    const place = describedPlace(output, outputs);
    const why = output.notRun();
    if (why) notRun.push({ ...place, ...why });
    else (output.isCheck ? checks : runs).push(place);
  }
  return {
    version: 1,
    document,
    inputs: namedFirst(
      inputs.map(input => ({
        ...describedPlace(input, inputs),
        ...(values ? { value: input.saved() } : {}),
      }))
    ),
    outputs: namedFirst(runs),
    checks: namedFirst(checks),
    notRun: namedFirst(notRun),
    ...describedVariables(opened.graph().variables, values),
    ...warned(damageWarnings(opened.damaged())),
  };
}

function run(given: Given): number {
  const path = given.arguments[DOCUMENT.name];
  const json = given.values(FORMAT.name)[0] === 'json';
  const opened = openedOr(path, json);
  if (typeof opened === 'number') return opened;
  const values = given.has('values');
  const description = describeDocument(opened, baseName(path), values);
  // For whoever can give them: an agent's description has no such list
  const secrets = describedSecrets(path, opened);
  const all = secrets.secrets.length ? { ...description, secrets: secrets.secrets } : description;
  print(json ? `${printJson(all)}\n` : describedText(description, values, secrets));
  if (!json) tellWarnings(description);
  return EXIT.done;
}

export const describe: Command = {
  name: 'describe',
  summary: 'cli.commands.describe.summary',
  arguments: [DOCUMENT],
  options: [
    { name: 'values', help: 'cli.commands.describe.options.values.help' },
    { ...FORMAT, choices: ['text', 'json'] },
  ],
  examples: [
    { line: 'describe packet.bitsmixer.bineye', help: 'cli.commands.describe.examples.plain' },
    {
      line: 'describe packet.bitsmixer.bineye --values',
      help: 'cli.commands.describe.examples.values',
    },
  ],
  notes: [],
  exitCodes: ['done', 'usage', 'unreadable'],
  run: given => Promise.resolve(run(given)),
};
