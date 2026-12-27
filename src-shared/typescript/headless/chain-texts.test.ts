/**
 * @jest-environment node
 */
import { encodingOf } from '../tools/bitsmixer/encodings/encodings';
import {
  manifestWithTexts,
  TEXT_BYTES,
} from '../tools/bitsmixer/projection/chain-texts-test-utils';
import { runDocument, utf8 } from './test-documents';
import { installHost } from './test-host';

interface Loaded {
  cmd: string;
  graph: { chains: Record<string, { nodes: Record<string, { value?: { hex: string } }> }> };
}

it('runs the chains of a document with their texts, their tables not here at first', async () => {
  expect(encodingOf('gbk')?.ready).toBe(false);
  installHost({});
  const manifest = manifestWithTexts();
  const { log, result } = await runDocument({ manifest, otherValues: utf8('x') });
  expect(result.outputs.map(({ name }) => name)).toEqual([
    'View s10',
    'View s11',
    'View s20',
    'View s21',
  ]);
  const loads = (log.commands as unknown as Loaded[]).filter(({ cmd }) => cmd === 'load');
  expect(loads).toHaveLength(2);
  for (const { graph } of loads) {
    const inputs = Object.values(graph.chains).flatMap(({ nodes }) => nodes.n1 ?? []);
    expect(inputs.map(({ value }) => value?.hex)).toEqual(TEXT_BYTES);
  }
});
