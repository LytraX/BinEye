import { SvgContext2D } from '@utils/graphics/svg-context-2d';
import {
  drawWordsSection,
  WordSection,
  getWordsSectionCanvasHeight,
} from '@/words/ui/selectors/integer-words-selector/integer-words-selector';
import { SelectorNode } from '../../nodes/selector/selector-node';
import type { NodeKindDefinition } from '../types';
import { integerWordsSelectorModel, IntegerWordsSelectorNode } from './model';
import { selectedWordKeys } from './ports';

export const integerWordsSelectorDefinition: NodeKindDefinition<
  'selector.integer-words',
  IntegerWordsSelectorNode,
  void
> = {
  ...integerWordsSelectorModel,
  view: {
    component: SelectorNode,
    titleKey: 'tools.words.nodes.selectorIntegerWords',
    colorToken: 'selector',
    minSize: { width: 280, height: 260 },
  },
  palette: [
    {
      group: 'selector',
      order: 0,
      labelKey: 'tools.words.nodes.selectorIntegerWords',
      options: () => undefined,
    },
  ],
  exportContent: {
    bodyHeight(_node, _nodeWidth, value) {
      const BOTTOM_PAD = 10;
      if (!value) return 60;
      const resolution = value.bits;
      let y = 10;
      // Full-size section
      y +=
        getWordsSectionCanvasHeight({ wordSize: resolution, count: 1, blocksPerRow: 1, rows: 1 }) +
        4;
      // Sub-word sections
      const minWordSize = resolution === 8 ? 4 : 8;
      let currentSize = resolution / 2;
      let sectionCount = 1;
      while (currentSize >= minWordSize && sectionCount < 12) {
        const count = Math.floor(resolution / currentSize);
        let blocksPerRow = Math.min(count, 16);
        if (blocksPerRow > 1) {
          blocksPerRow = Math.pow(2, Math.floor(Math.log2(blocksPerRow)));
        }
        const rows = Math.ceil(count / blocksPerRow);
        y += getWordsSectionCanvasHeight({ wordSize: currentSize, count, blocksPerRow, rows }) + 4;
        currentSize = currentSize / 2;
        sectionCount++;
      }
      y += BOTTOM_PAD;
      return y;
    },

    render(node, dims, { bits }, { colors }) {
      const contentWidth = dims.width;
      // Render word sections stacked vertically
      const sectionParts: string[] = [];
      let yOffset = 10;

      // Every selected word, connected or not, as the node shows them
      const selectedWords = selectedWordKeys(node.selections ?? []);

      // Build sections (same logic as component)
      const resolution = bits;
      const sections: WordSection[] = [];
      sections.push({ wordSize: resolution, count: 1, blocksPerRow: 1, rows: 1 });
      const minWordSize = resolution === 8 ? 4 : 8;
      let currentSize = resolution / 2;
      while (currentSize >= minWordSize && sections.length < 12) {
        const count = Math.floor(resolution / currentSize);
        let blocksPerRow = Math.min(count, 16);
        if (blocksPerRow > 1) {
          blocksPerRow = Math.pow(2, Math.floor(Math.log2(blocksPerRow)));
        }
        sections.push({
          wordSize: currentSize,
          count,
          blocksPerRow,
          rows: Math.ceil(count / blocksPerRow),
        });
        currentSize = currentSize / 2;
      }

      for (const section of sections) {
        const sectionCtx = new SvgContext2D();
        drawWordsSection(
          sectionCtx,
          section,
          contentWidth - 10,
          selectedWords,
          { fillColor: '#f3b352', emptyColor: colors.borderColor, fontColor: colors.fontColor },
          null
        );
        const sectionHeight = getWordsSectionCanvasHeight(section);
        sectionParts.push(
          `<g transform="translate(5, ${yOffset})">\n${sectionCtx.toSvgContent()}\n</g>`
        );
        yOffset += sectionHeight + 4;
      }

      return sectionParts.join('\n');
    },
  },
};
