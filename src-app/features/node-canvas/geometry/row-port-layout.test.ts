import assert from 'node:assert/strict';
import { visibleRowAnchors } from './row-anchors';
import { layoutRowPorts, ROW_PORT_SPACING, type RowPortMarker } from './row-port-layout';

const runs = 2048;

function randomFor(seed: number) {
  let state = seed;
  return (max: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * max);
  };
}

it('keeps the outline geometry deterministic and places each wire once', () => {
  for (let seed = 0; seed < runs; seed++) {
    const random = randomFor(seed + 53821);
    const size = 1 + (seed % 256);
    const rows = [{ id: 'root', parent: null as string | null, level: 1 }];
    const parents = [rows[0]];
    for (let i = 1; i < size; i++) {
      const parent = parents[random(parents.length)];
      const row = { id: 'row-' + i, parent: parent.id, level: parent.level + 1 };
      rows.push(row);
      parents.length = parent.level;
      if (row.level < 64) parents.push(row);
    }
    const containers = new Set(rows.flatMap(r => r.parent ?? []));
    const folds = new Set(rows.filter(r => containers.has(r.id) && random(7) === 0).map(r => r.id));
    const owners = visibleRowAnchors(rows, folds);
    const groups = new Map<string, string[]>();
    const wires: string[] = [];
    const inputs = rows.map(r => {
      const sockets =
        r.parent === null ? [] : containers.has(r.id) || random(2) ? ['key'] : ['key', 'value'];
      return sockets.map(role => {
        const id = r.id + ':' + role;
        const owner = owners.get(r.id);
        assert(owner);
        const wired = random(3) === 0;
        if (wired) {
          wires.push(id);
          if (owner !== r.id) groups.set(owner, [...(groups.get(owner) ?? []), id]);
        }
        return { id, wired, owner };
      });
    });
    let scrollHeight = 0;
    const markers: RowPortMarker[] = [];
    rows.forEach((row, i) => {
      if (owners.get(row.id) !== row.id) return;
      const folded = groups.get(row.id);
      const own = inputs[i];
      const rules = !folded && (own.some(p => p.wired) || random(2) === 0);
      own.forEach((p, index) => {
        const y = index ? (rules ? 45 : 25.5) : folded || (own.length > 1 && !rules) ? 8.5 : 17;
        markers.push({ id: p.id, y: scrollHeight + y, ports: p.wired ? [p.id] : [] });
      });
      if (folded)
        markers.push({
          id: row.id + ':fold',
          y: scrollHeight + (own.length ? 25.5 : 17),
          bundle: true,
          ports: folded,
        });
      scrollHeight += rules ? 56 : 34;
    });
    const height = 48 + random(920);
    const top = random(Math.max(1, scrollHeight - height + 1));
    const bottom = top + height;
    const before = JSON.stringify({ scrollHeight, markers });
    const layout = layoutRowPorts(markers, top, bottom);
    assert.deepEqual(layout, layoutRowPorts(markers, top, bottom));
    assert.equal(layout.overflow, 0, 'row heights leave enough room for every visible port');
    assert.equal(JSON.stringify({ scrollHeight, markers }), before);
    assert.deepEqual(layout.markers.flatMap(marker => marker.ports).sort(), wires.sort());
    for (let i = 0; i < layout.markers.length; i++) {
      const marker = layout.markers[i];
      assert(marker.y >= top - ROW_PORT_SPACING && marker.y <= bottom + ROW_PORT_SPACING);
      if (i) assert(marker.y - layout.markers[i - 1].y >= ROW_PORT_SPACING);
    }
    for (const marker of markers.filter(m => !m.bundle && m.y >= top && m.y <= bottom)) {
      assert(layout.markers.includes(marker), 'a visible free or wired socket keeps its place');
    }
  }
});

it('gathers excess wired sockets without moving the preceding visible cell', () => {
  const { markers, overflow } = layoutRowPorts(
    [
      { id: 'a', y: 1, ports: ['a'] },
      { id: 'b', y: 2, ports: ['b'] },
      { id: 'c', y: 3, ports: [] },
      { id: 'fold', y: 40, bundle: true, ports: ['d'] },
      { id: 'e', y: 41, ports: ['e'] },
    ],
    0,
    100
  );
  expect(overflow).toBe(3);
  expect(markers.map(m => [m.id, m.y, m.ports])).toEqual([
    ['~top', -16, ['b', 'd']],
    ['a', 1, ['a']],
    ['e', 41, ['e']],
  ]);
});
