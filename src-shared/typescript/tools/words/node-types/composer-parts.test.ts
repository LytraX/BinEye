/**
 * The composers' shared value rule (`composeParts`) and its invalid inputs.
 * Spec: docs/en/architecture/sheets/calculator/nodes/COMPOSER.md, "Common to all composers".
 */
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { ComputedValue } from '@shared/tools/words/node-values';
import { composeParts, composerInvalidInputs } from './composer-parts';
import type { NodeInputs } from './model-types';

const PORTS = ['input-0', 'input-1', 'input-2', 'input-3'];
const SOURCE = { id: 'src' } as CalculatorNode;

/** Inputs where each listed port is connected and receives its value (`null`: no value) */
function inputs(values: Record<string, ComputedValue>): NodeInputs {
  return {
    value: port => values[port] ?? null,
    source: port => (port in values ? SOURCE : undefined),
  };
}

const v = (value: bigint, bits: 8 | 16 | 32 | 64): ComputedValue => ({
  value,
  bits,
  signed: false,
});

describe('composeParts', () => {
  it('places each part at its index, the first one the least significant', () => {
    const value = composeParts(
      inputs({ 'input-0': v(0x9abcdef0n, 32), 'input-1': v(0x12345678n, 32) }),
      PORTS.slice(0, 2),
      32
    );
    expect(value).toEqual({ value: 0x123456789abcdef0n, bits: 64, signed: false });
  });

  it('takes an unconnected input as 0', () => {
    const value = composeParts(
      inputs({ 'input-0': v(0x5678n, 16), 'input-1': v(0x1234n, 16), 'input-3': v(0xabcdn, 16) }),
      PORTS,
      16
    );
    expect(value).toEqual({ value: 0xabcd000012345678n, bits: 64, signed: false });
  });

  it('zero-extends an input narrower than its part', () => {
    const value = composeParts(
      inputs({ 'input-0': v(0x12n, 8), 'input-1': v(0x34n, 8) }),
      PORTS.slice(0, 2),
      16
    );
    expect(value).toEqual({ value: 0x00340012n, bits: 32, signed: false });
  });

  it('has no value when a connected input has none', () => {
    expect(
      composeParts(inputs({ 'input-0': v(0x12n, 8), 'input-1': null }), PORTS.slice(0, 2), 8)
    ).toBeNull();
  });

  it('has no value when an input is wider than its part, whatever number it holds', () => {
    expect(
      composeParts(inputs({ 'input-0': v(0x12n, 8), 'input-1': v(0x12n, 16) }), PORTS, 8)
    ).toBeNull();
  });

  it('has no value with no input connected', () => {
    expect(composeParts(inputs({}), PORTS, 8)).toBeNull();
  });

  it('gives a value with one input connected', () => {
    expect(composeParts(inputs({ 'input-2': v(0xffn, 8) }), PORTS, 8)).toEqual({
      value: 0xff0000n,
      bits: 32,
      signed: false,
    });
  });
});

describe('composerInvalidInputs', () => {
  it('lists the inputs whose value is wider than their part', () => {
    const values = new Map<string, ComputedValue>([
      ['input-0', v(1n, 8)],
      ['input-1', v(1n, 16)],
      ['input-2', null],
      ['input-3', v(1n, 64)],
    ]);
    expect(composerInvalidInputs(values, PORTS, 8)).toEqual(['input-1', 'input-3']);
    expect(composerInvalidInputs(values, PORTS, 16)).toEqual(['input-3']);
  });

  it('lists none without inputs', () => {
    expect(composerInvalidInputs(undefined, PORTS, 8)).toEqual([]);
  });
});
