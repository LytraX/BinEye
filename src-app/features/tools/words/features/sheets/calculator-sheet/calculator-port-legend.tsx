/**
 * The calculator's legend of the ports (NODE_KINDS.md, "Port shapes"): the canvas's panel
 * (features/node-canvas/ui/port-legend.tsx) with the three things a port carries, and a port with
 * something wrong, which keeps its shape and is red whatever its side.
 */
import { useTranslation } from '@i18n';
import { themeCssColor } from '@shared/theme/theme';
import {
  LegendRow,
  LegendSection,
  LegendShape,
  LegendSides,
  LegendState,
  PortLegend,
} from '@features/node-canvas/ui/port-legend';
import { PORT_GLYPHS, type PortCarries } from '@shared/tools/words/node-types/port-shapes';

const CANVAS = themeCssColor('tools.words.sheets.calculator.background');
const NODE = themeCssColor('tools.words.sheets.calculator.nodes.background');

const CARRIES: readonly PortCarries[] = ['number', 'bit', 'mapper'];

export function CalculatorPortLegend() {
  const { t } = useTranslation();
  return (
    <PortLegend tool="words" ground={NODE} canvas={CANVAS}>
      <LegendSection title={t('ui.ports.legend.types')}>
        {CARRIES.map(carries => (
          <LegendRow key={carries} name={carries}>
            <LegendShape glyph={PORT_GLYPHS[carries]} />
            <span>{t(`tools.words.nodes.portLegend.${carries}`)}</span>
          </LegendRow>
        ))}
      </LegendSection>
      <LegendState glyphs={[PORT_GLYPHS.number, PORT_GLYPHS.bit]} />
      <LegendSides>
        <LegendRow name="invalid">
          <LegendShape glyph={PORT_GLYPHS.number} invalid />
          <span>{t('ui.ports.legend.invalid')}</span>
        </LegendRow>
      </LegendSides>
    </PortLegend>
  );
}
