import fs from 'node:fs';
import path from 'node:path';
import type { OpSpec } from '../op-spec';
import {
  nodeSpec,
  slotsParam,
  TEMPLATE_DEFAULT,
  templateEdit,
  templateEnginePort,
  templateNames,
  templatePortId,
  templatePortRead,
  templateProblem,
  templateRename,
  templateRules,
  templateSlotOf,
  withSlotRule,
} from './template';
import { readTextSlots, renameTextSlot, textSlots, type SlotSyntax } from './text-slots';

const params = (template: string, slots?: string, syntax?: SlotSyntax) => ({
  template,
  ...(syntax ? { syntax } : {}),
  slots: slots ?? slotsParam(templateNames(template, syntax).map(name => ({ name }))),
});

const spec = {
  id: 'text.template.fill',
  inputs: Array.from({ length: 256 }, (_, k) => ({
    id: `slot${k + 1}`,
    type: 'bytes',
    accepts: ['text', 'number', 'bool'],
    variadic: { min: 0, max: 256 },
  })),
  outputs: [{ id: 'out', type: 'text' }],
  params: [],
} as unknown as OpSpec;

describe('the Template node', () => {
  it('reads each distinct slot once, in the order it first appears', () => {
    expect(templateNames('${b} ${a} ${b} $${c} ${_x9}')).toEqual(['b', 'a', '_x9']);
    expect(templateNames('$${a}')).toEqual([]);
    expect(templateNames('$$${a}')).toEqual([]);
    expect(templateNames(TEMPLATE_DEFAULT)).toEqual(['name']);
  });

  it('refuses a template as it is typed, with the op’s words and where it is', () => {
    expect(templateProblem('a ${b')).toEqual({
      error: 'slotUnclosed',
      values: { position: '3', open: '${', close: '}', escape: '$${' },
      start: 2,
      end: 4,
    });
    expect(templateProblem('${1a}')).toMatchObject({
      error: 'slotName',
      values: { position: '1' },
      start: 0,
      end: 5,
    });
    expect(templateProblem('${}')).toMatchObject({ error: 'slotName', values: { position: '1' } });
    const many = Array.from({ length: 257 }, (_, k) => '${s' + k + '}').join('');
    expect(templateProblem(many)).toEqual({ error: 'templateSlotsMax', values: { limit: '256' } });
    expect(templateProblem(many.slice(0, many.lastIndexOf('$')))).toBeNull();
    expect(templateProblem('é'.repeat(1 << 19))).toBeNull();
    expect(templateProblem('é'.repeat((1 << 19) + 1))).toEqual({
      error: 'templateSize',
      values: { limit: '1 MiB' },
    });
    expect(templateNames('a ${b')).toEqual([]);
  });

  it('writes the rules canonically: by name, defaults left out', () => {
    expect(
      slotsParam([
        { name: 'a', escape: 'none', bytes: 'base64', missing: 'fail' },
        { name: 'b', missing: 'empty', escape: 'url', bytes: 'hex' },
      ])
    ).toBe('[{"name":"a"},{"bytes":"hex","escape":"url","missing":"empty","name":"b"}]');
    const p = params('${a}${b}');
    expect(withSlotRule(p, 'a', { escape: 'none' })).toBeNull();
    expect(withSlotRule(p, 'zz', { escape: 'json' })).toBeNull();
    expect(withSlotRule(p, 'b', { escape: 'json' })).toBe(
      '[{"name":"a"},{"escape":"json","name":"b"}]'
    );
  });

  it('reads a document’s older XML rule as XML attribute, and writes it so', () => {
    const p = params('${a}', '[{"escape":"xml","name":"a"}]');
    expect(templateRules(p)).toEqual([{ name: 'a', escape: 'xmlAttribute' }]);
    expect(withSlotRule(p, 'a', { missing: 'empty' })).toBe(
      '[{"escape":"xmlAttribute","missing":"empty","name":"a"}]'
    );
    expect(templateRules(params('${a}', '[{"escape":"xmlText","name":"a"}]'))).toEqual([
      { name: 'a', escape: 'xmlText' },
    ]);
  });

  it('keeps rules and wires by name: edits elsewhere, a move, a rename, a removal', () => {
    const p = params('${a} and ${b}', '[{"escape":"json","name":"a"},{"bytes":"hex","name":"b"}]');
    const elsewhere = templateEdit(p, 'Now: ${a} and ${b}.');
    expect(elsewhere?.slots).toBe(p.slots);
    expect([...(elsewhere?.kept ?? [])]).toEqual([
      ['a', 'a'],
      ['b', 'b'],
    ]);
    expect(elsewhere?.removed).toEqual([]);

    const moved = templateEdit(p, '${b} then ${a}');
    expect(moved?.slots).toBe('[{"bytes":"hex","name":"b"},{"escape":"json","name":"a"}]');
    expect(moved?.removed).toEqual([]);

    const renamed = templateEdit(p, '${user} and ${b}');
    expect(renamed?.kept.get('user')).toBe('a');
    expect(renamed?.removed).toEqual([]);
    expect(templateRules({ template: renamed?.template, slots: renamed?.slots })).toEqual([
      { name: 'user', escape: 'json' },
      { name: 'b', bytes: 'hex' },
    ]);

    // Two names changed at once: neither is a rename
    const both = templateEdit(p, '${x} and ${y}');
    expect([...(both?.kept ?? [])]).toEqual([]);
    expect(both?.removed).toEqual(['a', 'b']);
    expect(both?.slots).toBe('[{"name":"x"},{"name":"y"}]');

    const removed = templateEdit(p, 'only ${b}');
    expect(removed?.removed).toEqual(['a']);
    expect(removed?.slots).toBe('[{"bytes":"hex","name":"b"}]');

    // A name that was there already is the same slot, not a rename
    const merged = templateEdit(p, '${b} and ${b}');
    expect(merged?.removed).toEqual(['a']);

    expect(templateEdit(p, '${a')).toBeNull();
  });

  it('renames a slot used twice in every place, its rules kept; typing one place at a time drops it', () => {
    const p = params('${a} ${a} ${b}', '[{"escape":"url","name":"a"},{"name":"b"}]');
    // Typed one occurrence at a time, the last one leaves `a` gone and `c` new: no rename
    expect(templateEdit(p, '${c} ${a} ${b}')?.removed).toEqual([]);
    const typedAll = templateEdit(params('${c} ${a} ${b}', p.slots), '${c} ${c} ${b}');
    expect(typedAll?.removed).toEqual(['a']);

    const renamed = templateRename(p, 'a', 'c');
    expect(renamed?.template).toBe('${c} ${c} ${b}');
    expect(renamed?.removed).toEqual([]);
    expect(renamed?.kept.get('c')).toBe('a');
    expect(renamed?.slots).toBe('[{"escape":"url","name":"c"},{"name":"b"}]');
    // A taken name, or one that isn't one, isn't a rename
    expect(templateRename(p, 'a', 'b')).toBeNull();
    expect(templateRename(p, 'a', '1x')).toBeNull();
  });

  it('renames in the form each slot is written in', () => {
    expect(renameTextSlot('$a ${a} $ab $$a', 'shell', 'a', 'user')).toBe('$user ${user} $ab $$a');
    expect(renameTextSlot('{{ a }}{{a}} {a}', 'mustache', 'a', 'b')).toBe('{{ b }}{{b}} {a}');
    expect(renameTextSlot('{{a}} {a} }}', 'brace', 'a', 'b')).toBe('{{a}} {b} }}');
    expect(renameTextSlot('%a% %%a%%', 'percent', 'a', 'b')).toBe('%b% %%a%%');
    expect(renameTextSlot('%a%%%a%', 'percent', 'a', 'b')).toBeNull();
    expect(renameTextSlot('${a', 'dollar', 'a', 'b')).toBeNull();
  });

  it('gives each slot a port id of its own, so a slot may be named as any port', () => {
    // `out` is the op's output, `slot1` and `in` other ops' ports: each slot is still its own port
    const p = params('${out} ${in} ${slot1} ${slot:x}', undefined);
    expect(templateNames(p.template)).toEqual([]);
    const q = params('${out} ${in} ${slot1} ${out}');
    const shaped = nodeSpec(spec, q);
    expect(shaped.inputs.map(i => i.id)).toEqual(['slot:out', 'slot:in', 'slot:slot1']);
    expect(shaped.outputs.map(o => o.id)).toEqual(['out']);
    const ids = [...shaped.inputs.map(i => i.id), ...shaped.outputs.map(o => o.id)];
    expect(new Set(ids).size).toBe(ids.length);
    expect(
      ['slot:out', 'slot:in', 'slot:slot1', 'out', 'slot1'].map(n => templateEnginePort(q, n))
    ).toEqual(['slot1', 'slot2', 'slot3', null, null]);
    expect(templateSlotOf('slot:out')).toBe('out');
    expect(templateSlotOf('out')).toBeNull();
    expect(templatePortId('in')).toBe('slot:in');
    // A wire saved with the bare name reads as the slot's port
    expect(templatePortRead('name')).toBe('slot:name');
    expect(templatePortRead('slot:name')).toBe('slot:name');
  });

  it('gives a node’s spec its slots as ports, the same object for the same template and syntax', () => {
    const one = nodeSpec(spec, params('${a}${b}'));
    expect(one.inputs.map(p => [p.id, p.optional, 'variadic' in p])).toEqual([
      ['slot:a', true, false],
      ['slot:b', true, false],
    ]);
    expect(nodeSpec(spec, params('${a}${b}', 'other rules'))).toBe(one);
    expect(nodeSpec(spec, {}).inputs.map(p => p.id)).toEqual(['slot:name']);
    // The braces read `${b}`'s `{b}` too: a dollar is text to them
    expect(nodeSpec(spec, params('{a}${b}$c', undefined, 'brace')).inputs.map(p => p.id)).toEqual([
      'slot:a',
      'slot:b',
    ]);
    const other = { ...spec, id: 'text.trim.trim' } as OpSpec;
    expect(nodeSpec(other, params('${a}'))).toBe(other);
  });

  it('changes the syntax: the text read again, a name still there keeps its rules', () => {
    const p = params('%a% ${b}', '[{"escape":"json","name":"b"}]');
    const percent0 = templateEdit(p, p.template, 'percent');
    expect(percent0?.syntax).toBe('percent');
    expect(percent0?.removed).toEqual(['b']);
    expect(percent0?.slots).toBe('[{"name":"a"}]');
    const brace = templateEdit(p, p.template, 'brace');
    expect(brace?.removed).toEqual([]);
    expect(brace?.slots).toBe('[{"escape":"json","name":"b"}]');
    // A syntax that refuses the text isn't switched to: the node keeps its syntax and slots
    expect(templateEdit(p, 'a % b ${b}', 'percent')).toBeNull();
    expect(templateEdit(params('{a', undefined, 'dollar'), '{a', 'brace')).toBeNull();
    const shell = templateEdit(
      params('${b} $c', '[{"escape":"json","name":"b"}]'),
      '${b} $c',
      'shell'
    );
    expect(shell?.slots).toBe('[{"escape":"json","name":"b"},{"name":"c"}]');
  });

  it('reads the five syntaxes with their literals and refusals', () => {
    const names = (text: string, syntax: SlotSyntax) => {
      const r = textSlots(text, syntax);
      return 'names' in r ? r.names : r.error + '@' + r.position;
    };
    expect(names('$a ${b} $$c $5 $', 'shell')).toEqual(['a', 'b']);
    expect(names('{{"k": {v}}}', 'brace')).toEqual(['v']);
    expect(names('a}', 'brace')).toBe('slotStray@2');
    expect(names('{{ a }} { } }} {{b}}', 'mustache')).toEqual(['a', 'b']);
    expect(names('{{#a}}', 'mustache')).toBe('slotTag@1');
    expect(names('é {{a', 'mustache')).toBe('slotUnclosedTag@3');
    expect(names('%a%%%%b%', 'percent')).toEqual(['a', 'b']);
    expect(names('50% off', 'percent')).toBe('slotUnclosed@3');
    // The highlight's pieces: a slot's name within it, an escape apart
    const read = readTextSlots('x {{ a }}', 'mustache');
    expect('tokens' in read && read.tokens).toEqual([
      { kind: 'text', start: 0, end: 2 },
      { kind: 'slot', start: 2, end: 9, name: 'a', nameStart: 5, nameEnd: 6 },
    ]);
    const refused = readTextSlots('ab $$ ${c', 'shell');
    expect('error' in refused && [refused.start, refused.end, refused.tokens]).toEqual([
      6,
      7,
      [
        { kind: 'text', start: 0, end: 3 },
        { kind: 'escape', start: 3, end: 5 },
        { kind: 'text', start: 5, end: 6 },
      ],
    ]);
  });

  it.each([
    ['%x|width=50%, height=25%%', 'width=50%, height=25%', ''],
    ['% x | width \t=\t50% \t% suffix', ' width \t=\t50% \t', ' suffix'],
    ['%x|width=50%, height=25%', 'width=50%, height=25', ''],
  ])('reads percent options and leaves the trailing text in %s', (text, options, tail) => {
    const result = readTextSlots(text, 'percent');
    if ('error' in result) throw new Error(result.error);
    expect(result.tokens[0]).toMatchObject({ kind: 'slot', name: 'x', options });
    expect(text.slice(result.tokens[0].end)).toBe(tail);
  });

  it.each([
    ['%x|width=abc50%%', 'slotUnclosed', 16],
    ['%x|width 50%%', 'slotUnclosed', 13],
    ['%x|width=\n50%%', 'slotName', 1],
    ['%x|as=text\r,width=50%%', 'slotName', 1],
  ])('refuses malformed percent options in %s', (text, error, position) => {
    expect(readTextSlots(text, 'percent')).toMatchObject({ error, position });
  });

  /** The engine's vectors: the page reads every template as the engine did */
  it('reads every vector’s template as the engine does, in its syntax', () => {
    const file = path.resolve(__dirname, '../../../../ops/text/template/vectors/made.json');
    const doc = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      cases: {
        name: string;
        params: { template: string; syntax?: SlotSyntax; slots: string };
        error?: string | { key: string; values: Record<string, string> };
      }[];
    };
    let read = 0;
    for (const c of doc.cases) {
      const syntax = c.params.syntax ?? 'dollar';
      const problem = templateProblem(c.params.template, syntax);
      const key = typeof c.error === 'string' ? c.error : c.error?.key;
      const word = key?.split('.').pop();
      if (problem && problem.error !== 'templateSize') {
        expect([c.name, problem.error, problem.values]).toEqual([
          c.name,
          word,
          typeof c.error === 'object' ? c.error.values : undefined,
        ]);
      } else if (word !== 'templateSlots') {
        const slotNames = (JSON.parse(c.params.slots) as { name: string }[]).map(r => r.name);
        expect([c.name, templateNames(c.params.template, syntax)]).toEqual([c.name, slotNames]);
      }
      read++;
    }
    expect(read).toBeGreaterThan(100);
  });
});
