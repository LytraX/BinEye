/**
 * BitsMixer's legend of the ports (UI.md "Ports"): the canvas's panel
 * (features/node-canvas/ui/port-legend.tsx) with a shape per type, a list's outline on any shape
 * (bytes, text, true or false and a number, each with its hover), and a wire's converter chip in
 * the wire chip's own look.
 */
import { useTranslation } from 'react-i18next';
import { themeCssColor } from '@shared/theme/theme';
import type { PortGlyph } from '@shared/domain/ports';
import {
  LegendNote,
  LegendRow,
  LegendSection,
  LegendShape,
  LegendSides,
  LegendState,
  LegendStrip,
  PortLegend as LegendPanel,
} from '@features/node-canvas/ui/port-legend';
import { hoverType, hoverTypeSentence } from '@/bitsmixer/features/nodes/port-hover';
import { listOf } from '@shared/tools/bitsmixer/list-types';
import { encodingOf } from '@shared/tools/bitsmixer/encodings/encodings';
import { wireChipClass } from './wire-chip';

const K = 'tools.bitsmixer.ports.legend';
const CANVAS = themeCssColor('tools.bitsmixer.sheet.background');
const NODE = themeCssColor('tools.bitsmixer.nodes.background');

/** The shapes, one per type (number and any value share the circle) */
const TYPES: readonly { type: string; glyph: PortGlyph; also?: string }[] = [
  { type: 'bytes', glyph: 'square' },
  { type: 'text', glyph: 'hollowSquare' },
  { type: 'record', glyph: 'framedSquare' },
  { type: 'image', glyph: 'halfSquare' },
  { type: 'bool', glyph: 'diamond' },
  { type: 'number', glyph: 'circle', also: 'any' },
];

/** The list row's samples: each type's shape with the list's outline */
const LISTS: readonly { item: string; glyph: PortGlyph }[] = [
  { item: 'bytes', glyph: 'square' },
  { item: 'text', glyph: 'hollowSquare' },
  { item: 'bool', glyph: 'diamond' },
  { item: 'number', glyph: 'circle' },
];

export function PortLegend() {
  const { t } = useTranslation();
  return (
    <LegendPanel tool="bitsmixer" ground={NODE} canvas={CANVAS}>
      <LegendSection title={t('ui.ports.legend.types')}>
        {TYPES.map(x => (
          <LegendRow key={x.type} name={x.type}>
            <LegendShape glyph={x.glyph} />
            <span>
              {hoverType(x.type)}
              {x.also && <LegendNote>, {hoverType(x.also)}</LegendNote>}
            </span>
          </LegendRow>
        ))}
        <LegendRow name="list">
          <LegendStrip>
            {LISTS.map(x => (
              <LegendShape
                key={x.item}
                glyph={x.glyph}
                stacked
                title={hoverTypeSentence(listOf(x.item))}
                data={{ 'data-bm-legend-list': x.item }}
              />
            ))}
          </LegendStrip>
          <span>{t(`${K}.lists`)}</span>
        </LegendRow>
      </LegendSection>

      <LegendState glyphs={['square', 'hollowSquare']} />
      <LegendSides />

      <LegendSection title={t(`${K}.converter`)}>
        <LegendRow name="converter">
          <span className={wireChipClass()} aria-hidden>
            {encodingOf('utf-8')?.short ?? 'UTF-8'}
          </span>
          <LegendNote>{t(`${K}.converterHint`)}</LegendNote>
        </LegendRow>
      </LegendSection>
    </LegendPanel>
  );
}
