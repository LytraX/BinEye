import '@i18n';
import { createRef } from 'react';
import { render } from '@testing-library/react';
import { createManifest, parseManifest } from '@shared/format/bitsmixer';
import { opText, specOf } from '@shared/tools/bitsmixer/ops';
import type { OpSpec } from '@shared/tools/bitsmixer/op-spec';
import { fromManifest } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { ParamRow } from '@/bitsmixer/features/nodes/param-row';
import { hidingLocks, rowsShown } from '@shared/tools/bitsmixer/param-rows';
import type { OpNode } from '@shared/tools/bitsmixer/projection/sheet';

// A row hidden by `visibleWhen` hides its port; a wired parameter's row is never
// hidden, and the setting that would hide it is locked; a sheet saved with a wire on a hidden row
// loads with the row shown and the setting locked at its saved value.
const SLICE = 'list.shape.slice';
const spec = (id: string): OpSpec => {
  const s = specOf(id);
  if (!s) throw new Error(`no ${id}`);
  return s;
};
const none = new Set<string>();
const param = (op: string, id: string) => {
  const p = spec(op).params.find(q => q.id === id);
  if (!p) throw new Error(`${op} has no ${id}`);
  return p;
};

describe('the rows a node shows', () => {
  it('hides a hidden row, and so its port (the drawn ports are the shown rows’)', () => {
    expect(rowsShown(spec(SLICE), { toEnd: false }, none)).toEqual([
      'start',
      'toEnd',
      'end',
      'step',
    ]);
    expect(rowsShown(spec(SLICE), { toEnd: true }, none)).toEqual(['start', 'toEnd', 'step']);
  });

  it('never hides a wired parameter’s row', () => {
    expect(rowsShown(spec(SLICE), { toEnd: true }, new Set(['end']))).toEqual([
      'start',
      'toEnd',
      'end',
      'step',
    ]);
  });

  it('locks the setting that would hide a wired row, naming it', () => {
    const upTo = opText(SLICE, 'params.end.label');
    expect(hidingLocks(spec(SLICE), new Set(['end']))).toEqual(new Map([['toEnd', upTo]]));
    // A wire on a row no setting hides locks nothing
    expect(hidingLocks(spec(SLICE), new Set(['start'])).size).toBe(0);
    expect(hidingLocks(spec(SLICE), none).size).toBe(0);
  });

  it('hides a row with the setting that shows it, and locks both for its wire', () => {
    const pixels = spec('image.raw.to-bytes');
    const fixed = { format: 'rgb565', stride: 'fixed' };
    expect(rowsShown(pixels, fixed, none)).toEqual(['format', 'stride', 'rowBytes', 'bottomUp']);
    expect(rowsShown(pixels, { ...fixed, format: 'asIs' }, none)).toEqual(['format']);
    const size = opText('image.raw.to-bytes', 'params.rowBytes.label');
    expect(hidingLocks(pixels, new Set(['rowBytes']))).toEqual(
      new Map([
        ['stride', size],
        ['format', size],
      ])
    );
  });

  it('locks the setting that would hide a wired output (AES encrypt’s Tag)', () => {
    const aes = spec('cipher.aes.encrypt');
    const tag = opText('cipher.aes.encrypt', 'ports.tag.label');
    expect(hidingLocks(aes, none, new Set(['tag']))).toEqual(new Map([['mode', tag]]));
    // The main output and an unwired Tag lock nothing
    expect(hidingLocks(aes, none, new Set(['out'])).size).toBe(0);
    expect(hidingLocks(aes, none).size).toBe(0);
  });

  it('covers every op with a hidden row over a wireable parameter', () => {
    const cases: [string, string, string][] = [
      ['bridge.number.to-text', 'places', 'decimals'],
      ['bytes.range.slice', 'length', 'toEnd'],
      [SLICE, 'end', 'toEnd'],
      ['math.bits.test', 'bit', 'operation'],
    ];
    for (const [op, param, setting] of cases) {
      expect(hidingLocks(spec(op), new Set([param])).has(setting)).toBe(true);
    }
  });

  it('draws a locked setting disabled, its hover on the control, the port on the label', () => {
    const label = createRef<HTMLSpanElement>();
    const { container } = render(
      <>
        <ParamRow
          nodeId="n1"
          opId={SLICE}
          param={param(SLICE, 'toEnd')}
          value={true}
          wiredFrom={null}
          lockedBy={opText(SLICE, 'params.end.label')}
        />
        <ParamRow
          ref={label}
          nodeId="n1"
          opId={SLICE}
          param={param(SLICE, 'start')}
          value={0}
          wiredFrom={null}
        />
      </>
    );
    const locked = container.querySelector('[data-bm-param="toEnd"]') as HTMLElement;
    expect(locked.hasAttribute('data-bm-locked')).toBe(true);
    const box = locked.querySelector('input[type=checkbox]') as HTMLInputElement;
    expect(box.disabled).toBe(true);
    expect(box.checked).toBe(true);
    // The port's anchor is the label, not the row with its taller field
    expect(label.current?.hasAttribute('data-bm-param-label')).toBe(true);
    expect(label.current?.textContent).toContain(opText(SLICE, 'params.start.label'));
  });

  it('loads a sheet saved with a wire on a hidden row: the row shown, nothing removed', () => {
    const r = parseManifest(
      JSON.stringify({
        ...createManifest('doc-1'),
        sheets: [
          {
            id: 'sheet-1',
            displayName: 'Sheet 1',
            zoom: 1,
            pan: { x: 0, y: 0 },
            nodes: [
              { id: 'n1', type: 'numberInput', x: 0, y: 0, text: '3', bits: 16, signed: true },
              {
                id: 'n2',
                type: 'op',
                x: 300,
                y: 0,
                op: SLICE,
                opVersion: 1,
                params: { start: 0, toEnd: true, end: 0 },
              },
            ],
            edges: [{ from: { node: 'n1', port: 'out' }, to: { node: 'n2', port: 'end' } }],
          },
        ],
        sources: [],
      })
    );
    if (!r.success) throw new Error(JSON.stringify(r.error));
    const sheet = fromManifest(r.manifest).sheets[0];
    const node = sheet.nodes.find(n => n.id === 'n2') as OpNode;
    expect(node.params.toEnd).toBe(true);
    expect(sheet.edges).toHaveLength(1);
    const wired = new Set(sheet.edges.filter(e => e.to.node === 'n2').map(e => e.to.port));
    expect(rowsShown(spec(SLICE), node.params, wired)).toContain('end');
    expect(hidingLocks(spec(SLICE), wired).has('toEnd')).toBe(true);
  });
});
