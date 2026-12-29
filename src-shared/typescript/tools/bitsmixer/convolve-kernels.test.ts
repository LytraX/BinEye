import { CONVOLVE, KERNEL_TEXTS, kernelNumbers } from './convolve-kernels';
import { ops, readJson } from './op-spec-support';

interface Case {
  name: string;
  params: Record<string, string>;
  out?: unknown;
}

describe('Convolve’s kernels', () => {
  const spec = ops.find(o => o.spec.id === CONVOLVE);
  if (!spec) throw new Error(CONVOLVE);

  it('are the ones the op names, by the vectors that give them as numbers', () => {
    const { cases } = readJson(`${spec.dir}/vectors/convolve.json`) as { cases: Case[] };
    const kernels = spec.spec.params.find(p => p.id === 'kernel');
    expect(kernels?.values).toEqual([...Object.keys(KERNEL_TEXTS), 'own']);
    for (const [name, text] of Object.entries(KERNEL_TEXTS)) {
      const named = cases.find(c => c.name === `kernel ${name}`);
      const own = cases.find(c => c.name === `kernel ${name}, as numbers`);
      expect(own?.params.weights).toBe(text);
      expect(own?.out).toEqual(named?.out);
    }
    expect(spec.spec.params.find(p => p.id === 'weights')?.default).toBe(KERNEL_TEXTS.sharpen);
  });

  it('start Your own, and leave what was typed', () => {
    const { sharpen, box, emboss } = KERNEL_TEXTS;
    expect(kernelNumbers('box', 'own', sharpen)).toBe(box);
    expect(kernelNumbers('sharpen', 'own', sharpen)).toBeNull();
    expect(kernelNumbers('emboss', 'own', '1 2 3')).toBeNull();
    // Left as it was, nobody typed it
    expect(kernelNumbers('own', 'emboss', box)).toBe(sharpen);
    expect(kernelNumbers('own', 'emboss', '1 2 3')).toBeNull();
    expect(kernelNumbers('box', 'emboss', sharpen)).toBeNull();
    expect(kernelNumbers('emboss', 'own', sharpen)).toBe(emboss);
  });
});
