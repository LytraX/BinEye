import '@i18n';
import { hashChain } from '@shared/format/bitsmixer/chains';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { checksOf, checksProbe, checksWords, failedWords, runChecks } from './chain-checks';

import { runtime } from '@/bitsmixer/engine/runtime';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { BmError } from '@shared/tools/bitsmixer/client/errors';

const xy = { x: 0, y: 0 };
const ID = `ch-${'c'.repeat(32)}`;

/** A row: the size of A, = a typed number */
const sizeIs = (id: string, n: string, extra = {}) => ({
  id,
  what: { input: 'A', prop: 'size' },
  test: 'eq',
  against: { kind: 'typed', text: n },
  ...extra,
});

function definition(rows: unknown[] | null): ChainDoc {
  const d = {
    id: ID,
    defVersion: 1,
    hash: '',
    history: [],
    card: { name: 'Checked' },
    inputs: [{ port: 'i1', node: 'c1' }],
    outputs: [{ port: 'o1', node: 'c2' }],
    params: [],
    pair: null,
    sheet: {
      nodes: [
        {
          id: 'c1',
          ...xy,
          type: 'chainInput',
          port: 'i1',
          name: 'Data',
          order: 0,
          valueType: 'bytes',
          test: { form: 'hex', value: '616263' },
        },
        { id: 'r', ...xy, type: 'op', op: 'bytes.order.reverse', params: { unit: 1 } },
        {
          id: 'c2',
          ...xy,
          type: 'chainOutput',
          port: 'o1',
          name: 'Out',
          order: 0,
          valueType: 'bytes',
        },
        ...(rows
          ? [
              {
                id: 'k',
                ...xy,
                type: 'monitor',
                monitorType: 'check',
                kindVersion: 1,
                checkVersion: 1,
                width: 320,
                height: 160,
                inputs: ['A'],
                rows,
              },
            ]
          : []),
      ],
      edges: [
        { from: { node: 'c1', port: 'out' }, to: { node: 'r', port: 'in' } },
        { from: { node: 'r', port: 'out' }, to: { node: 'c2', port: 'in' } },
        ...(rows ? [{ from: { node: 'r', port: 'out' }, to: { node: 'k', port: 'A' } }] : []),
      ],
    },
    sources: [],
    view: { zoom: 1, pan: xy },
  } as unknown as ChainDoc;
  return { ...d, hash: hashChain(d) };
}

const t = (key: string, v?: Record<string, unknown>) => `${key}${v ? JSON.stringify(v) : ''}`;

describe('a chain version’s checks', () => {
  it('a probe of the definition on its own: its test values, each row’s result end', () => {
    const d = definition([
      sizeIs('r1', '3', { name: 'Three bytes' }),
      sizeIs('r2', '4'),
      sizeIs('r3', '5', { disabled: true }),
    ]);
    const probe = checksProbe(d, [d], '~p~', t);
    // The Chain input gives its test value
    expect(probe.graph.nodes['~p~c1']).toEqual({
      type: 'input',
      value: { hex: '616263', valueType: 'bytes' },
    });
    // Every id is the probe's
    expect(Object.keys(probe.graph.nodes).every(id => id.startsWith('~p~'))).toBe(true);
    expect(
      (probe.graph.wires ?? []).every(w => w.from.startsWith('~p~') && w.to.startsWith('~p~'))
    ).toBe(true);
    // Two rows counted (a disabled row isn't), each reading a node of the probe
    expect(probe.rows.map(r => r.line)).toEqual([
      'Three bytes',
      expect.stringContaining('tools.bitsmixer.nodes.check.tests.eq'),
    ]);
    for (const r of probe.rows) {
      expect(r.final).not.toBeNull();
      expect(probe.graph.nodes[r.final?.node ?? '']).toBeDefined();
    }
  });

  it('a passing and a failing check counted, in words', () => {
    const d = definition([sizeIs('r1', '3'), sizeIs('r2', '4')]);
    const [pass, fail] = checksProbe(d, [d], '~p~', t).rows;
    const r = checksOf([
      { row: pass, passed: true, notChecked: false },
      { row: fail, passed: false, notChecked: false },
    ]);
    expect(r).toEqual({
      total: 2,
      passed: 1,
      failing: [{ check: expect.any(String), line: fail.line, notChecked: false }],
    });
    expect(checksWords(r)).toBe('1 of 2 checks passed');
    expect(failedWords(r.failing[0])).toContain('fails');
  });

  it('a row that can’t be checked has no end, and doesn’t pass', () => {
    const d = definition([{ ...sizeIs('r1', '3'), what: { input: 'B', prop: 'size' } }]);
    const [row] = checksProbe(d, [d], '~p~', t).rows;
    expect(row.final).toBeNull();
    expect(checksOf([{ row, passed: false, notChecked: true }]).failing[0].notChecked).toBe(true);
  });

  it('a definition without a Check: "No checks"', () => {
    const d = definition(null);
    expect(checksProbe(d, [d], '~p~', t).rows).toEqual([]);
    expect(checksWords({ total: 0, passed: 0, failing: [] })).toBe('No checks');
  });
});

describe('running checks', () => {
  const d = definition([sizeIs('r1', '3')]);
  let cancel: jest.Mock;
  let setProbe: jest.SpyInstance;
  let engineClient: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers();
    cancel = jest.fn();
    setProbe = jest.spyOn(runtime, 'setProbe').mockImplementation(() => undefined);
    jest.spyOn(runtime, 'whenSent').mockResolvedValue();
    engineClient = jest.spyOn(runtime, 'engineClient').mockResolvedValue({
      request: () => ({ result: new Promise(() => undefined), cancel }),
      enforceCancels: jest.fn(),
    } as unknown as BmClient);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('reports an unchecked row when a cancelled request never settles', async () => {
    const pending = runChecks(d, [d]);
    await jest.advanceTimersByTimeAsync(30000);
    const result = await pending;
    expect(result.failing[0].notChecked).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(setProbe).toHaveBeenLastCalledWith(expect.any(String), null);
  });

  it('aborts active requests and removes the probe', async () => {
    const controller = new AbortController();
    const pending = runChecks(d, [d], controller.signal);
    const refused = expect(pending).rejects.toHaveProperty('name', 'AbortError');
    await jest.advanceTimersByTimeAsync(0);
    controller.abort();
    await refused;
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(setProbe).toHaveBeenLastCalledWith(expect.any(String), null);
  });

  it('re-reads a check when a waiting Report publishes HTML', async () => {
    const request = jest
      .fn()
      .mockImplementationOnce(() => ({
        result: Promise.reject(new BmError('stale', 'The Report value changed.')),
        cancel,
      }))
      .mockImplementationOnce(() => ({
        result: Promise.resolve({ bytes: Uint8Array.of(1) }),
        cancel,
      }));
    engineClient.mockResolvedValue({ request } as unknown as BmClient);
    await expect(runChecks(d, [d])).resolves.toMatchObject({ total: 1, passed: 1 });
    expect(request).toHaveBeenCalledTimes(2);
    expect(setProbe).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Object),
      expect.objectContaining({ sheet: expect.any(Object), prefix: expect.any(String) })
    );
  });
});
