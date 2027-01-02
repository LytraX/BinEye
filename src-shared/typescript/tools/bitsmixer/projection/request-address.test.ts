import {
  editParameters,
  parametersOf,
  writePart,
  type AddressParts,
  type RowEdit,
} from './request-address';

const parts = (address: string): AddressParts => ({ address, parked: [] });
const shown = (at: AddressParts) =>
  parametersOf(at).map(({ name, value, off }) => `${off ? '-' : ''}${name}=${value}`);

/** Numbers from 0 to below `n`, the same ones for a seed */
function randomOf(seed: number) {
  let state = seed;
  return (n: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * n);
  };
}

describe('an address and its parameters', () => {
  it('are one thing: the table reads the address', () => {
    expect(shown(parts('https://a.example/x?b=2&a=1&b=3&flag&=x#part?c=1'))).toEqual([
      'b=2',
      'a=1',
      'b=3',
      'flag=',
      '=x',
    ]);
    expect(shown(parts('https://a.example/?q=caf%C3%A9+au%20lait%ZZ%FF'))).toEqual([
      'q=café au lait%ZZ%FF',
    ]);
    expect(shown(parts('https://a.example/'))).toEqual([]);
  });

  it('change together, and nothing else of a pasted address does', () => {
    const pasted = parts('https://a.example/a%2fb?One=%e2%82%ac&x=a+b&&y=%7e#top');
    const set = editParameters(pasted, { action: 'set', at: 1, value: 'ä & =?#+%' });
    expect(set.address).toBe(
      'https://a.example/a%2fb?One=%e2%82%ac&x=%C3%A4%20%26%20%3D%3F%23%2B%25&&y=%7e#top'
    );
    expect(shown(set)[1]).toBe('x=ä & =?#+%');
    // The same value again is no change, however it was written
    expect(editParameters(pasted, { action: 'set', at: 0, value: '€' })).toEqual(pasted);
  });

  it('keep a parameter that is switched off at its place', () => {
    const off = editParameters(parts('https://a.example/?a=1&b=%7e&c=3'), {
      action: 'turn',
      at: 1,
      off: true,
    });
    expect(off.address).toBe('https://a.example/?a=1&c=3');
    expect(shown(off)).toEqual(['a=1', '-b=~', 'c=3']);
    expect(editParameters(off, { action: 'turn', at: 1, off: false })).toEqual(
      parts('https://a.example/?a=1&b=%7e&c=3')
    );
    // The address typed shorter meanwhile: it stays, after what is left
    expect(shown({ ...off, address: 'https://a.example/' })).toEqual(['-b=~']);
  });

  it('leave a name in double braces as it is', () => {
    expect(writePart('a b/{{id}}&{{ x')).toBe('a%20b/{{id}}%26%7B%7B%20x');
    const slot = editParameters(parts('https://a.example/?id=1'), {
      action: 'set',
      at: 0,
      value: '{{id}}',
    });
    expect(slot.address).toBe('https://a.example/?id={{id}}');
  });

  it('stay the same thing through any changes of both', () => {
    const texts = ['', 'a', 'é ', 'x&y', '=', 'a+b', '100%', '%41', '#?', '{{id}}', '😀', 'a/b:c'];
    for (let seed = 1; seed <= 150; seed++) {
      const random = randomOf(seed);
      const text = () => texts[random(texts.length)];
      let now = parts('https://a.example/p%2Fq#end');
      let model: { name: string; value: string; off: boolean }[] = [];
      for (let step = 0; step < 30; step++) {
        const before = parametersOf(now).map(row => row.text);
        const at = random(model.length + 1);
        const isRow = at < model.length;
        const kind = isRow ? random(7) : 0;
        let touched: string[] = [];
        if (kind === 6) {
          // The address typed: one more parameter at its end
          const [name, value] = [text(), text()];
          const mark = now.address.includes('?') ? '&' : '?';
          const piece = `${encodeURIComponent(name)}=${encodeURIComponent(value)}`;
          now = { ...now, address: now.address.replace('#', `${mark}${piece}#`) };
          const last = model.reduce((k, row, i) => (row.off ? k : i + 1), 0);
          // Those that are off after it go further down by their places
          const rows = parametersOf(now);
          const index = rows.findIndex((row, k) => k >= last && !row.off);
          model = [...model.slice(0, index), { name, value, off: false }, ...model.slice(index)];
          touched = [piece];
        } else {
          const edits: RowEdit[] = [
            { action: 'set', at, name: text() },
            { action: 'set', at, value: text() },
            { action: 'turn', at, off: random(2) === 1 },
            { action: 'remove', at },
            { action: 'duplicate', at },
            { action: 'move', at, to: random(model.length) },
          ];
          const edit = edits[kind];
          now = editParameters(now, edit);
          const row = { ...(model[at] ?? { name: '', value: '', off: false }) };
          const rest = model.filter((_, k) => k !== at);
          if (edit.action === 'set') {
            row.name = edit.name ?? row.name;
            row.value = edit.value ?? row.value;
            model = [...rest.slice(0, at), row, ...rest.slice(at)];
            touched = [parametersOf(now)[at].text];
          } else if (edit.action === 'turn') model[at].off = edit.off;
          else if (edit.action === 'remove') model = rest;
          else if (edit.action === 'duplicate')
            model = [...model.slice(0, at), row, ...model.slice(at)];
          else if (edit.action === 'move')
            model = [...rest.slice(0, edit.to), row, ...rest.slice(edit.to)];
        }
        const rows = parametersOf(now);
        expect(rows.map(({ name, value, off }) => ({ name, value, off }))).toEqual(model);
        // No piece but the one that was changed is written again
        for (const row of rows) expect([...before, ...touched]).toContain(row.text);
        expect(now.address).toMatch(/^https:\/\/a\.example\/p%2Fq(\?[^#]*)?#end$/);
        // As the browser reads what will be sent; it drops a piece with nothing in it
        const sent = [...new URL(now.address).searchParams];
        expect(sent).toEqual(
          rows.filter(row => !row.off && row.text).map(({ name, value }) => [name, value])
        );
      }
    }
  });
});
