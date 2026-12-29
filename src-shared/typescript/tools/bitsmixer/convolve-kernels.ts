/**
 * The kernels that Convolve names, as the text *Your own* starts from. The engine has the same texts
 * (`ops/image/convolve/convolve.cpp`); the op's vectors hold the two together
 */
export const CONVOLVE = 'image.filter.convolve';

export const KERNEL_TEXTS: Readonly<Record<string, string>> = {
  sharpen: '0 -1 0\n-1 5 -1\n0 -1 0',
  box: '1 1 1\n1 1 1\n1 1 1',
  gaussian3: '1 2 1\n2 4 2\n1 2 1',
  gaussian5: '1 4 6 4 1\n4 16 24 16 4\n6 24 36 24 6\n4 16 24 16 4\n1 4 6 4 1',
  laplacian: '0 1 0\n1 -4 1\n0 1 0',
  sobelAcross: '-1 0 1\n-2 0 2\n-1 0 1',
  sobelDown: '-1 -2 -1\n0 0 0\n1 2 1',
  emboss: '-2 -1 0\n-1 1 1\n0 1 2',
};

/**
 * The numbers to set beside another choice of kernel, or null where they stay: *Your own* starts from
 * the kernel chosen before, and goes back to the default when it's left as it was. Typed numbers stay
 */
export function kernelNumbers(from: string, to: string, numbers: string): string | null {
  const typed = !Object.values(KERNEL_TEXTS).includes(numbers);
  if (typed || from === to) return null;
  const next = to === 'own' ? KERNEL_TEXTS[from] : KERNEL_TEXTS.sharpen;
  return next === undefined || next === numbers ? null : next;
}
