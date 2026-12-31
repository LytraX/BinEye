/**
 * An op's page, made from the op's own files: its spec, its texts and its examples. Nobody writes
 * one, so nothing on it can differ from what the op does.
 */
import { encodingOf } from '../tools/bitsmixer/encodings/encodings';
import { numberValueText, readNumber } from '../tools/bitsmixer/number-value';
import {
  visibleValues,
  type OpExample,
  type OpParam,
  type OpPort,
  type OpSpec,
  type OpTexts,
} from '../tools/bitsmixer/op-spec';
import { opFieldDescription } from '../tools/bitsmixer/op-texts';
import { SIZE_UNITS } from '../tools/bitsmixer/projection/repeat-form';
import { hexToBytes } from '../utils/hex';
import { IMAGE_TRAILER, readImageTrailer } from '../tools/bitsmixer/image-value';
import { opAddress, referenceAddress, type DocLanguage } from './address';
import { fieldsPart, heading, opTextRun, type Block, type Field, type Inline } from './body';
import type { DocComponentData, PageLink } from './components';
import {
  exampleDrawing,
  isHexValue,
  opDrawing,
  type DrawingWords,
  type DrawnNumber,
  type DrawnOp,
} from './drawing';
import type { DocPage } from './page';
import { fill, type AppTexts, type DocsPageTexts } from './texts';

/** An op's files, as the build reads them */
export interface DocOp {
  spec: OpSpec;
  texts: OpTexts;
  /** `encode/base64-encode` */
  folder: string;
  examples: OpExample[];
}

export interface OpPageTools {
  language: DocLanguage;
  texts: DocsPageTexts;
  app: AppTexts;
  ops: ReadonlyMap<string, DocOp>;
  /** The engine's own errors, by key */
  engineErrors: Record<string, string>;
}

/** How many errors show before the page asks to show the rest */
const ERRORS_SHOWN = 8;
/** Inputs that differ only by their number are one line from this many on */
const SPAN = 4;

/** A byte count nothing is rounded in: in the largest unit that divides it, `64 KiB`, `16320 B` */
export function exactSize(bytes: number): string {
  let unit = 0;
  let count = bytes;
  while (count && count % 1024 === 0 && unit < SIZE_UNITS.length - 1) {
    count /= 1024;
    unit++;
  }
  return `${count} ${SIZE_UNITS[unit]}`;
}

/** The ends of what a whole number can be here: as a parameter's limit they stand for none */
const NO_LIMIT: readonly unknown[] = [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER];

export function opLink(op: DocOp, language: DocLanguage): PageLink {
  return {
    title: op.texts.title,
    address: opAddress(language, op.folder),
    category: op.spec.category,
  };
}

/** The name of an error's value in an op as words: the op's own, the shared one, or its identifier */
export function slotWords(
  op: string,
  name: string,
  { slots, opSlots }: Pick<DocsPageTexts, 'slots' | 'opSlots'>
): string {
  return (
    opSlots[op]?.[name] ??
    slots[name] ??
    name.replace(/([A-Z])/g, (_, c: string) => ` ${c.toLowerCase()}`)
  );
}

function typeWords(type: string, items: readonly string[] | undefined, app: AppTexts): string {
  const item = /^list<(\w+)>$/.exec(type)?.[1];
  const names = item ? [item] : type === 'list' ? items : undefined;
  if (!names?.length) return app.types[type] ?? type;
  return fill(app.listOf, { items: names.map(name => app.plural[name]).join(' / ') });
}

/** A bytes literal's text: hex in pairs, else as it's written */
function literalText(value: Record<string, string>): string {
  return 'hex' in value ? value.hex.replace(/(..)(?=.)/g, '$1 ') : (value.text ?? value.base64);
}

function paramValueText(
  texts: DocsPageTexts,
  op: Pick<DrawnOp, 'texts'>,
  param: OpParam,
  value: unknown
): string {
  const { on, off, empty } = texts.facts;
  if (typeof value === 'boolean') return value ? on : off;
  if (typeof value === 'object' && value) {
    return literalText(value as Record<string, string>) || empty;
  }
  const text = String(value);
  if (param.type === 'enum') return op.texts.params[param.id].values?.[text] ?? text;
  if (param.type === 'encoding')
    return op.texts.params[param.id].values?.[text] ?? encodingOf(text)?.name ?? text;
  if (text === '') return empty;
  // A break or a tab would be lost among the node's words
  return /[\n\r\t]/.test(text) ? JSON.stringify(text).slice(1, -1) : text;
}

function shortText(hex: string): string | null {
  const text = String.fromCharCode(...hexToBytes(hex));
  return /^[ -~]{1,4}$/.test(text) ? text : null;
}

export function drawingWords(tools: OpPageTools): DrawingWords {
  const { texts, app } = tools;
  return {
    ...texts.drawing,
    typeWords: (type, items) => typeWords(type, items, app),
    paramValue: (op, param, value) => {
      const text = paramValueText(texts, op, param, value);
      const letters = isHexValue(value) ? shortText((value as { hex: string }).hex) : null;
      return letters === null ? text : `${text} "${letters}"`;
    },
    imageText: hex => imageText(hex, app),
    errorWords: (key, values) => errorWords(key, values, tools),
  };
}

function imageText(hex: string, app: AppTexts): string {
  const info = readImageTrailer(hexToBytes(hex.slice(-2 * IMAGE_TRAILER)));
  if (!info) throw new Error('an example gives an image that has no trailer');
  return `${info.width} × ${info.height} · ${app.pixelFormats[info.format]}`;
}

/** A number value's text, and the width and sign it has when they were chosen, as they decide results */
function drawnNumber(hex: string, { signed, unsigned }: DocsPageTexts['drawing']): DrawnNumber {
  const bytes = hexToBytes(hex);
  const number = readNumber(bytes);
  return {
    text: numberValueText(bytes) ?? hex,
    ...(number?.kind === 'integer' && number.widthChosen
      ? { note: fill(number.signed ? signed : unsigned, { bits: number.width }) }
      : {}),
  };
}

function errorWords(key: string, values: Record<string, string>, tools: OpPageTools): string {
  const at = key.lastIndexOf('.errors.');
  const owner = key.slice(0, at);
  const name = key.slice(at + '.errors.'.length);
  const errors =
    owner === 'engine' ? tools.engineErrors : (tools.ops.get(owner)?.texts.errors ?? {});
  const text = (values.count === '1' ? errors[`${name}_one`] : undefined) ?? errors[name];
  if (!text) throw new Error(`no words for the error ${key}`);
  // Without a value for it, a place keeps its readable name
  return text
    .replace(
      /\{\{(\w+)\}\}/g,
      (_, v: string) => values[v] ?? `‹${slotWords(owner, v, tools.texts)}›`
    )
    .replace(/`/g, '');
}

const drawnOp = (op: DocOp, language: DocLanguage): DrawnOp => ({
  spec: op.spec,
  texts: op.texts,
  ...(op.spec.internal ? {} : { address: opAddress(language, op.folder) }),
});

/** An op by its id, as a drawing needs it */
export function opOf(tools: OpPageTools): (id: string) => DrawnOp {
  return id => {
    const op = tools.ops.get(id);
    if (!op) throw new Error(`there is no op "${id}"`);
    return drawnOp(op, tools.language);
  };
}

export function opCard(op: DocOp, tools: OpPageTools, own = false): DocComponentData['OpCard'] {
  const alone = opDrawing(drawnOp(op, tools.language), drawingWords(tools));
  if (own) delete alone.nodes[0].address;
  return {
    page: opLink(op, tools.language),
    line: own ? null : opTextRun(op.texts.description),
    drawing: alone,
  };
}

export function opExample(
  op: DocOp,
  example: OpExample,
  tools: OpPageTools
): DocComponentData['Example'] {
  const caption = op.texts.examples?.[example.id];
  if (!caption) throw new Error(`${op.spec.id}: the example "${example.id}" has no caption`);
  return {
    caption: opTextRun(caption),
    drawing: exampleDrawing(example, opOf(tools), drawingWords(tools), hex =>
      drawnNumber(hex, tools.texts.drawing)
    ),
    open: `${op.folder}#${example.id}`,
  };
}

/** `16, 24 or 32`, `1 to 72`, `at least 1` */
function amountWords(
  amount: number | number[] | { min?: number; max?: number },
  texts: DocsPageTexts
): string {
  const { or, range, atLeast, atMost } = texts.facts;
  if (typeof amount === 'number') return String(amount);
  if (Array.isArray(amount)) return listWords(amount.map(String), or);
  const { min, max } = amount;
  if (min !== undefined && max !== undefined) return fill(range, { min, max });
  return min !== undefined ? fill(atLeast, { min }) : fill(atMost, { max: max ?? 0 });
}

function listWords(items: readonly string[], word: string): string {
  if (items.length < 2) return items.join('');
  // An item with a comma of its own ("Integer, 8 bits") would read as two
  const mark = items.some(item => item.includes(',')) ? ';' : ',';
  return `${items.slice(0, -1).join(`${mark} `)} ${word} ${items.at(-1)}`;
}

type Facts = Field['facts'];

function constraintFacts(
  constraint: OpPort['constraint'],
  type: string,
  texts: DocsPageTexts
): Facts {
  const { facts } = texts;
  if (!constraint) return [];
  const unit = type === 'text' ? facts.characters : facts.bytes;
  const out: Facts = [];
  if (constraint.len !== undefined)
    out.push({ name: facts.length, text: [`${amountWords(constraint.len, texts)} ${unit}`] });
  if (constraint.width !== undefined)
    out.push({ name: facts.width, text: [amountWords(constraint.width, texts)] });
  if (constraint.multipleOf !== undefined)
    out.push({ name: facts.length, text: [fill(facts.multipleOf, { n: constraint.multipleOf })] });
  return out;
}

/** When a parameter or an output is there: "Mode is GCM" */
function shownFact(op: DocOp, when: OpParam['visibleWhen'], texts: DocsPageTexts): Facts {
  if (!when) return [];
  const param = op.spec.params.find(p => p.id === when.param);
  if (!param) throw new Error(`${op.spec.id}: no parameter "${when.param}"`);
  const values = visibleValues(when).map(v => paramValueText(texts, op, param, v));
  return [
    {
      name: texts.facts.shownWhen,
      text: [
        fill(texts.facts.is, {
          name: op.texts.params[param.id].label,
          values: listWords(values, texts.facts.or),
        }),
      ],
    },
  ];
}

function portField(op: DocOp, port: OpPort, tools: OpPageTools): Field {
  const { texts, app } = tools;
  const { facts } = texts;
  const own = op.texts.ports[port.id];
  const from = port.typeOf && op.texts.ports[port.typeOf]?.label;
  return {
    id: `port-${port.id}`,
    key: { id: port.id },
    name: own.label,
    type: typeWords(port.type, port.items, app),
    text: opTextRun(opFieldDescription(own)),
    facts: [
      ...(port.optional ? [{ name: facts.optional, text: [] }] : []),
      ...(port.accepts
        ? [
            {
              name: facts.alsoTakes,
              text: [port.accepts.map(type => typeWords(type, undefined, app)).join(', ')],
            },
          ]
        : []),
      ...(from ? [{ name: facts.follows, text: [from] }] : []),
      ...constraintFacts(port.constraint, port.type, texts),
      ...shownFact(op, port.visibleWhen, texts),
    ],
  };
}

/** The inputs' fields; a run of them that differ only by their number is one */
function inputFields(op: DocOp, tools: OpPageTools): Field[] {
  const stem = (port: OpPort) => port.id.replace(/\d+$/, '');
  const fields: Field[] = [];
  const { inputs } = op.spec;
  for (let i = 0; i < inputs.length; ) {
    let end = i + 1;
    while (end < inputs.length && stem(inputs[end]) === stem(inputs[i])) end++;
    const field = portField(op, inputs[i], tools);
    if (end - i >= SPAN) {
      const to = inputs[end - 1].id;
      const last = op.texts.ports[to].label;
      fields.push({
        ...field,
        name: fill(tools.texts.facts.span, { first: field.name, last }),
        key: { id: inputs[i].id, to },
      });
    } else {
      fields.push(field, ...inputs.slice(i + 1, end).map(port => portField(op, port, tools)));
    }
    i = end;
  }
  return fields;
}

/** Everything a parameter's port takes: "text or list" */
function portTypes(
  { type, accepts = [] }: NonNullable<OpParam['port']>,
  texts: DocsPageTexts,
  app: AppTexts
): string {
  const types = [type, ...accepts].map(name => typeWords(name, undefined, app));
  return listWords([...new Set(types)], texts.facts.or);
}

function paramField(op: DocOp, param: OpParam, tools: OpPageTools): Field {
  const { texts, app } = tools;
  const { facts } = texts;
  const own = op.texts.params[param.id];
  const number = (value: number | string) =>
    param.unit === 'bytes' ? exactSize(Number(value)) : String(value);
  const limits: Facts = [];
  const [min, max] = [param.min, param.max].map(v => (NO_LIMIT.includes(v) ? undefined : v));
  if (min !== undefined || max !== undefined) {
    const words =
      min !== undefined && max !== undefined
        ? fill(facts.range, { min: number(min), max: number(max) })
        : min !== undefined
          ? fill(facts.atLeast, { min: number(min) })
          : fill(facts.atMost, { max: number(max ?? 0) });
    limits.push({ name: facts.values, text: [words] });
  }
  if (param.alphabet) {
    const { size, exclude } = param.alphabet;
    limits.push({
      name: facts.length,
      text: [
        fill(facts.alphabet, { size }) +
          (exclude ? fill(facts.without, { characters: exclude }) : ''),
      ],
    });
  }
  const constraints = constraintFacts(param.constraint, param.type, texts);
  if (param.lenBy) {
    const by = fill(facts.lengthBy, { name: op.texts.params[param.lenBy.param].label });
    const lengths = constraints.find(fact => fact.name === facts.length);
    if (lengths) lengths.text = [...lengths.text, `, ${by}`];
    else limits.push({ name: facts.length, text: [by] });
  }
  const value =
    param.unit === 'bytes'
      ? number(param.default as number)
      : paramValueText(texts, op, param, param.default);
  const shown = isHexValue(param.default) ? fill(facts.hex, { value }) : value;
  return {
    id: `param-${param.id}`,
    key: { id: param.id, ...(param.values ? { values: param.values } : {}) },
    name: own.label,
    type: texts.paramTypes[param.type],
    text: opTextRun(opFieldDescription(own)),
    ...(param.values && own.values
      ? { values: param.values.map(id => own.values?.[id] ?? id) }
      : {}),
    facts: [
      { name: facts.default, text: [shown] },
      ...limits,
      ...constraints,
      ...shownFact(op, param.visibleWhen, texts),
      ...(param.port ? [{ name: facts.wired, text: [portTypes(param.port, texts, app)] }] : []),
      ...(param.advanced ? [{ name: facts.moreOptions, text: [] }] : []),
    ],
  };
}

function tablePart(table: OpTexts['table']): Block[] {
  if (!table) return [];
  const cells = (row: string[]) => row.map(cell => opTextRun(cell));
  return [
    heading('table', table.title),
    { kind: 'table', head: cells(table.head), rows: table.rows.map(cells) },
  ];
}

export function opPage(op: DocOp, tools: OpPageTools): DocPage {
  const { language, texts, app } = tools;
  const { spec } = op;
  const { category } = spec;
  const params = spec.params.filter(p => !p.internal);
  const outputs = spec.outputs.filter(p => !p.internal);
  const slot = (name: string) => slotWords(spec.id, name, texts);
  // A plural's other form says the same, and so can the errors of different causes
  const errorTexts = new Set(
    Object.entries(op.texts.errors)
      .filter(([key]) => !/_(zero|one|two|few|many)$/.test(key))
      .map(([, text]) => text)
  );
  const errors = [...errorTexts].map((text): Block[] => [
    { kind: 'paragraph', children: opTextRun(text, slot) },
  ]);
  const maxInput = spec.limits?.maxInput;
  const more: { name: string; text: Inline[] }[] = [
    ...(spec.aliases?.length
      ? [{ name: texts.op.alsoFoundAs, text: [spec.aliases.join(', ')] }]
      : []),
    ...(maxInput ? [{ name: texts.facts.largestInput, text: [exactSize(maxInput)] }] : []),
    { name: texts.op.since, text: [spec.since] },
    { name: texts.op.id, text: [{ kind: 'code' as const, children: [spec.id] }] },
  ];
  return {
    address: opAddress(language, op.folder),
    kind: 'op',
    section: 'bitsmixer',
    title: op.texts.title,
    description: opTextRun(op.texts.description),
    trail: [
      { title: texts.sections.bitsmixer.title, address: referenceAddress(language, 'bitsmixer') },
      {
        title: app.categories[category],
        address: referenceAddress(language, 'bitsmixer', 'ops', category),
      },
    ],
    category,
    search: {
      aliases: spec.aliases ?? [],
      id: spec.id,
      words: [
        ...new Set(
          [...spec.inputs.slice(0, SPAN), ...outputs, ...params].flatMap(part => [
            part.id,
            (op.texts.ports[part.id] ?? op.texts.params[part.id]).label,
          ])
        ),
      ],
    },
    body: [
      { kind: 'component', name: 'OpCard', data: opCard(op, tools, true) },
      ...fieldsPart('inputs', texts.op.inputs, inputFields(op, tools)),
      ...fieldsPart(
        'outputs',
        texts.op.outputs,
        outputs.map(port => portField(op, port, tools))
      ),
      ...fieldsPart(
        'parameters',
        texts.op.parameters,
        params.map(param => paramField(op, param, tools))
      ),
      ...tablePart(op.texts.table),
      ...(op.examples.length
        ? [
            heading('examples', texts.op.examples),
            ...op.examples.map(
              (example): Block => ({
                kind: 'component',
                name: 'Example',
                data: opExample(op, example, tools),
              })
            ),
          ]
        : []),
      ...(errors.length
        ? [
            heading('errors', texts.op.errors),
            { kind: 'list' as const, fold: ERRORS_SHOWN, items: errors },
          ]
        : []),
      heading('more', texts.op.more),
      {
        kind: 'table',
        head: [],
        rows: more.map(({ name, text }) => [[name], text]),
      },
    ],
  };
}
