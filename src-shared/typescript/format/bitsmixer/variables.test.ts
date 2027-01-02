/** What a document's variables are read as, and that a read and an edit keep what they don't know */
import {
  canEditVariables,
  NO_VARIABLES,
  secretNamed,
  variableSecrets,
  variablesOf,
  withGroup,
  withNewGroup,
  type VariableGroup,
} from './variables';

const group = (id: string, more: object = {}) => ({
  ...{ id, name: id, picked: 'o1' },
  variables: [{ id: 'v1', name: 'root' }],
  environments: [{ id: 'o1', name: 'One', values: { v1: 'localhost' } }],
  ...more,
});
const ids = (raw: unknown) => variablesOf(raw).groups.map(({ id }) => id);

it('a document without the key has none', () => {
  expect(variablesOf(undefined)).toBe(NO_VARIABLES);
});

it.each([
  ['newer', { version: 2, groups: [group('a')], more: 1 }],
  ['damaged', { version: 0, groups: [] }],
  ['damaged', { version: '1', groups: [] }],
  ['damaged', { version: 1, groups: {} }],
  ['damaged', { version: 1 }],
  ['damaged', null],
  ['damaged', [1]],
  ['damaged', 'text'],
])('%s: kept whole, with nothing to use or to change', (state, raw) => {
  const read = variablesOf(raw);
  expect(read).toEqual({ state, raw, groups: [], unreadable: 0 });
  expect(canEditVariables(read)).toBe(false);
  expect(withNewGroup(read, group('b'))).toBeNull();
});

it.each([
  ['no object', 1],
  ['no id', group('a', { id: undefined })],
  ['an id that is none', group('a b')],
  ['no environment', group('a', { environments: [] })],
  [
    'two environments of one id',
    group('a', { environments: [1, 2].map(() => group('a').environments[0]) }),
  ],
  [
    'two variables of one id',
    group('a', { variables: [1, 2].map(() => ({ id: 'v1', name: 'x' })) }),
  ],
  ['a name that is no text', group('a', { name: 1 })],
])('a group with %s stays in its place, and the others work', (_what, bad) => {
  const raw = { version: 1, groups: [group('x'), bad, group('y')] };
  expect(ids(raw)).toEqual(['x', 'y']);
  expect(variablesOf(raw)).toMatchObject({ state: 'known', raw, unreadable: 1 });
  const edited = withGroup(variablesOf(raw), 'y', one => ({ ...one, name: 'Z' }));
  expect(edited?.raw).toEqual({
    ...raw,
    groups: [raw.groups[0], bad, { ...group('y'), name: 'Z' }],
  });
});

it('of two groups with one id the first is used, and both stay', () => {
  const raw = { version: 1, groups: [group('x'), group('x', { name: 'Other' })] };
  expect(variablesOf(raw).groups.map(({ name }) => name)).toEqual(['x']);
  const edited = withGroup(variablesOf(raw), 'x', () => null);
  expect(edited?.raw).toEqual({ version: 1, groups: [raw.groups[1]] });
});

it('an edit keeps what it doesn’t know, at every level', () => {
  const values = { v1: 'a', v2: { secret: 'KEY' }, gone: 'x' };
  const known = {
    ...group('x', { colour: 'blue' }),
    variables: [
      { id: 'v1', name: 'root', note: 1 },
      { id: 'v2', name: 'key' },
    ],
    environments: [{ id: 'o1', name: 'One', values, icon: 'dot' }],
  };
  const raw = { version: 1, order: [1], groups: [known] };
  const added = withNewGroup(variablesOf(raw), group('y') as VariableGroup);
  const edited = added && withGroup(added, 'x', one => ({ ...one, picked: 'o1', name: 'X' }));
  expect(edited?.raw).toEqual({ ...raw, groups: [{ ...known, name: 'X' }, group('y')] });
});

it('the key goes with the last group, unless it holds something else', () => {
  const only = withGroup(variablesOf({ version: 1, groups: [group('x')] }), 'x', () => null);
  expect(only).toBe(NO_VARIABLES);
  const more = withGroup(
    variablesOf({ version: 1, groups: [group('x')], order: 1 }),
    'x',
    () => null
  );
  expect(more?.raw).toEqual({ version: 1, groups: [], order: 1 });
});

describe('the secrets that variables name', () => {
  const named = (raw: unknown) => variableSecrets(raw).map(({ name }) => name);
  const keyed = (id: string, secret: unknown) => {
    const [first] = group(id).environments;
    return group(id, { environments: [{ ...first, values: { v1: secret } }] });
  };

  it.each([
    [{ secret: 'KEY' }, 'KEY'],
    [{ secret: 'KEY', note: 1 }, 'KEY'],
    [{ secret: 'two words' }, null],
    [{ secret: '' }, null],
    [{ secret: 1 }, null],
    [{ later: 'KEY' }, null],
    ['KEY', null],
    [null, null],
  ])('%j names %s', (value, name) => expect(secretNamed(value)).toBe(name));

  it('are those of every environment, also where nothing else can be used', () => {
    const [x] = keyed('x', { secret: 'ONE' }).environments as object[];
    const two = { ...x, id: 'o2', values: { v1: { secret: 'TWO' }, gone: { secret: 'THREE' } } };
    const known = group('x', { environments: [x, two] });
    const raw = { version: 1, groups: [known] };
    expect(named(raw)).toEqual(['ONE', 'TWO', 'THREE']);
    expect(named({ version: 2, sets: { a: known } })).toEqual(['ONE', 'TWO', 'THREE']);
    expect(named({ version: 1, groups: [{ ...known, id: 'no id' }] })).toHaveLength(3);
    expect(named(undefined)).toEqual([]);
  });

  it('an edit of something else leaves each value the one it was', () => {
    const raw = { version: 1, groups: [keyed('x', { secret: 'ONE' }), group('y')] };
    const edited = withGroup(variablesOf(raw), 'y', one => ({ ...one, name: 'Z' }));
    const [was] = variableSecrets(raw);
    expect(variableSecrets(edited?.raw)).toEqual([was]);
    expect(variableSecrets(edited?.raw)[0].value).toBe(was.value);
  });
});
