const UNITS = ['KiB', 'MiB', 'GiB', 'TiB'];

/** A byte count: `17 B`, `64 KiB`, `1.9 MiB`, `2 GiB` (one decimal under 100, none from 100) */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  let v = bytes / 1024;
  let u = 0;
  while (v >= 1024 && u < UNITS.length - 1) {
    v /= 1024;
    u++;
  }
  const text = v >= 100 || Number.isInteger(v) ? Math.round(v).toString() : v.toFixed(1);
  return `${text.replace(/\.0$/, '')} ${UNITS[u]}`;
}
