import type { OpSpec } from '../op-spec';
import {
  nodeSpec,
  slotsParam,
  TEMPLATE_DEFAULT,
  templateEdit,
  templateEnginePort,
  templateNames,
  templateProblem,
  templateRules,
  templateSlotOfPort,
  withSlotRule,
} from './template';

const params = (template: string, slots?: string) => ({
  template,
  slots: slots ?? slotsParam(templateNames(template).map(name => ({ name }))),
});

describe('the Template node', () => {
  it('reads each distinct slot once, in the order it first appears', () => {
    expect(templateNames('${b} ${a} ${b} $${c} ${_x9}')).toEqual(['b', 'a', '_x9']);
    expect(templateNames('$${a}')).toEqual([]);
    expect(templateNames('$$${a}')).toEqual([]);
    expect(templateNames(TEMPLATE_DEFAULT)).toEqual(['name']);
  });

  it('refuses a template as it is typed, with the op’s words', () => {
    expect(templateProblem('a ${b')).toEqual({ error: 'slotUnclosed', values: { position: '3' } });
    expect(templateProblem('${1a}')).toEqual({ error: 'slotName', values: { position: '1' } });
    expect(templateProblem('${}')).toEqual({ error: 'slotName', values: { position: '1' } });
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

  it('finds the engine port from a slot’s place, and back', () => {
    const p = params('${x}${y}${x}${z}');
    expect(['x', 'y', 'z', 'w'].map(n => templateEnginePort(p, n))).toEqual([
      'slot1',
      'slot2',
      'slot3',
      null,
    ]);
    expect(['slot2', 'slot4', 'slot0', 'out'].map(n => templateSlotOfPort(p, n))).toEqual([
      'y',
      null,
      null,
      null,
    ]);
  });

  it('gives a node’s spec its slots as ports, the same object for the same template', () => {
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
    const one = nodeSpec(spec, params('${a}${b}'));
    expect(one.inputs.map(p => [p.id, p.optional, 'variadic' in p])).toEqual([
      ['a', true, false],
      ['b', true, false],
    ]);
    expect(nodeSpec(spec, params('${a}${b}', 'other rules'))).toBe(one);
    expect(nodeSpec(spec, {}).inputs.map(p => p.id)).toEqual(['name']);
    const other = { ...spec, id: 'text.trim.trim' } as OpSpec;
    expect(nodeSpec(other, params('${a}'))).toBe(other);
  });
});
