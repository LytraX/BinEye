import {
  applyOption,
  completionOptions,
  completionQuery,
  contextAt,
  type CompletionContext,
  type CompletionData,
} from './completion-model';
import {
  completionKeyAction,
  reopensAfterAccept,
} from '@/bitsmixer/features/completion/completion-keys';
import { xpathContextAt } from './xpath-completion';
import { cssContextAt } from './css-completion';

const at = (text: string) => contextAt(text, text.length);
/** The context, which the case knows is there */
const ctxOf = (text: string): CompletionContext => {
  const c = at(text);
  if (!c) throw new Error('no context at ' + text);
  return c;
};
const objects = (names: Record<string, number>): CompletionData => ({
  kind: 'object',
  names: new Map(Object.entries(names)),
  itemNames: [],
});

describe("the Query field's completion", () => {
  it("reads where the caret is: after a dot, after [', after [", () => {
    expect(at('$.users[0].')).toMatchObject({ kind: 'member', prefix: '$.users[0]', partial: '' });
    expect(at('$.users[0].na')).toMatchObject({
      kind: 'member',
      prefix: '$.users[0]',
      partial: 'na',
    });
    expect(at("$.users[0]['a b")).toMatchObject({
      kind: 'quoted',
      prefix: '$.users[0]',
      partial: 'a b',
    });
    expect(at('$.users[')).toMatchObject({ kind: 'bracket', prefix: '$.users', partial: '' });
    expect(at('$.users[-')).toMatchObject({ kind: 'bracket', partial: '-' });
    // The descendant segment's `..` and a finished selector aren't completed
    expect(at('$..')).toBeNull();
    expect(at('$.users[0]')).toBeNull();
  });

  it("completes a filter's @ with the filtered array's items' members", () => {
    expect(at('$.users[?@.')).toMatchObject({
      kind: 'member',
      prefix: '$.users[*]',
      inFilter: true,
    });
    expect(at('$.users[?@.profile.ci')).toMatchObject({
      prefix: '$.users[*].profile',
      partial: 'ci',
    });
    expect(completionQuery(ctxOf('$.users[0].'))).toBe('$.users[0]');
  });

  it('offers the most common names, sorted, filtered by what is typed', () => {
    const data = objects({ name: 3, id: 3, 'a b': 1, nick: 1 });
    expect(completionOptions(ctxOf('$.users[*].'), data).map(o => o.label)).toEqual([
      'a b',
      'id',
      'name',
      'nick',
    ]);
    expect(completionOptions(ctxOf('$.users[*].n'), data).map(o => o.insert)).toEqual([
      '.name',
      '.nick',
    ]);
    // A name that needs quoting goes in as ['…'], with its escapes
    const quoted = completionOptions(ctxOf('$.users[*].a'), objects({ "it's a": 1 }));
    expect(quoted.map(o => o.insert)).toEqual(["['it\\'s a']"]);
  });

  it('keeps the 256 most common names', () => {
    const many: Record<string, number> = {};
    for (let i = 0; i < 300; i++) many[`k${String(i).padStart(3, '0')}`] = i < 256 ? 2 : 1;
    const labels = completionOptions(ctxOf('$.'), objects(many)).map(o => o.label);
    expect(labels).toHaveLength(256);
    expect(labels[255]).toBe('k255');
  });

  it("offers the selectors after [, and an array of objects' filters by its first item's members", () => {
    const data: CompletionData = { kind: 'array', names: new Map(), itemNames: ['id', 'role'] };
    expect(completionOptions(ctxOf('$.users['), data).map(o => o.label)).toEqual([
      '*',
      '0',
      '-1',
      '?@.',
      '?@.id',
      '?@.role',
    ]);
    expect(
      completionOptions(ctxOf('$.users[?@.r'), objects({ role: 1, id: 1 })).map(o => o.insert)
    ).toEqual(['.role']);
  });

  it('puts an option in at its place, the caret after it', () => {
    const text = '$.users[0].na';
    const ctx = ctxOf(text);
    const r = applyOption(text, text.length, ctx, { label: 'name', insert: '.name' });
    expect(r).toEqual({ text: '$.users[0].name', caret: 15 });
    const q = "$.a['x y']";
    const qc = contextAt(q, 7) as CompletionContext; // after `$.a['x `
    expect(applyOption(q, 7, qc, { label: 'x yz', insert: "['x yz']" }).text).toBe("$.a['x yz']");
    const b = '$.users[';
    expect(applyOption(b, b.length, ctxOf(b), { label: '*', insert: '[*]' })).toEqual({
      text: '$.users[*]',
      caret: 10,
    });
  });
});

describe('accepting an option (129 fix 1)', () => {
  it('maps the keys: with a list shown, and with none', () => {
    expect(completionKeyAction('Enter', true)).toBe('accept');
    expect(completionKeyAction('Tab', true)).toBe('accept');
    expect(completionKeyAction('Escape', true)).toBe('close');
    expect(completionKeyAction('ArrowDown', true)).toBe('down');
    expect(completionKeyAction('ArrowUp', true)).toBe('up');
    expect(completionKeyAction('a', true)).toBeNull();
    // No list: Enter and Escape are the field's
    expect(completionKeyAction('Enter', false)).toBeNull();
    expect(completionKeyAction('Escape', false)).toBeNull();
    expect(completionKeyAction('Tab', false)).toBeNull();
  });

  it('opens again only where a new name starts, never on the name just put in', () => {
    // `//a` with `a` accepted: the list mustn't stay open on `a`
    expect(reopensAfterAccept(xpathContextAt('//a', 3))).toBe(false);
    expect(reopensAfterAccept(xpathContextAt('//article', 9))).toBe(false);
    expect(reopensAfterAccept(xpathContextAt('//nav/child::', 13))).toBe(true);
    expect(reopensAfterAccept(xpathContextAt('count(', 6))).toBe(false);
    expect(reopensAfterAccept(cssContextAt('nav', 3))).toBe(false);
    expect(reopensAfterAccept(cssContextAt('li:nth-child(', 13))).toBe(false);
    expect(reopensAfterAccept(contextAt('$.users', 7))).toBe(false);
    expect(reopensAfterAccept(contextAt('$.users[?@.', 11))).toBe(true);
  });
});
