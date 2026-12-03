/** @jest-environment node */
// op-imports.mjs is an ES module that Jest doesn't load: the names are read under Node and the
// verdicts come back as JSON
import path from 'node:path';
import { spawnNode } from '../../jest/child-node';

const MODULE = path.join(__dirname, 'op-imports.mjs');

/** Each symbol's plain name and what it is refused as (null: allowed) */
function verdicts(symbols: string[]): { symbol: string; plain: string; refused: string | null }[] {
  const script = `
    import { plain, refusal } from ${JSON.stringify('file:///' + MODULE.replace(/\\/g, '/'))};
    const symbols = ${JSON.stringify(symbols)};
    console.log(JSON.stringify(symbols.map(s => ({ symbol: s, plain: plain(s), refused: refusal(s) }))));
  `;
  const r = spawnNode(['--input-type=module', '-e', script], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout);
}

describe('the refused imports', () => {
  it("finds MSVC's clock with the static runtime and through the DLL runtime's __imp_", () => {
    const names = [
      // The static runtime (the portable build): the CRT's own names
      '_Query_perf_counter',
      '_Query_perf_frequency',
      '_Xtime_get_ticks',
      // The DLL runtime (every other Windows build): the import thunk's name
      '__imp__Query_perf_counter',
      '__imp__Query_perf_frequency',
      '__imp__Xtime_get_ticks',
      // As plain() gives them
      'Query_perf_counter',
      'Query_perf_frequency',
      'Xtime_get_ticks',
    ];
    const got = verdicts(names);
    expect(got.map(v => v.refused)).toEqual(names.map(() => 'the clock'));
    expect(got.slice(3, 6).map(v => v.plain)).toEqual([
      'Query_perf_counter',
      'Query_perf_frequency',
      'Xtime_get_ticks',
    ]);
  });

  it('finds the C clock in every spelling', () => {
    const got = verdicts(['time', '_time64', '__imp__time64', '_time', 'clock_gettime']);
    expect(got.map(v => v.refused)).toEqual(Array(5).fill('the clock'));
  });

  it('lets the names an op does use through', () => {
    const got = verdicts([
      'memcpy',
      '__imp_memcpy',
      '_Xlength_error',
      '__imp__invalid_parameter',
      '??2@YAPEAX_K@Z',
      'operator new(unsigned __int64)',
      'std::_Xout_of_range(char const *)',
      'TimeoutProbe',
      'runtime_error',
    ]);
    expect(got.filter(v => v.refused !== null)).toEqual([]);
  });
});
