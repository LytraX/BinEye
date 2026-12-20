import React, { useRef, useLayoutEffect, useState, useCallback } from 'react';
import { useTranslation } from '@i18n';
import { BitIntResolution } from '@shared/domain/blocks';
import { BitInt } from '@shared/tools/words/bitint';
import type { DrawingContext } from '@utils/graphics/draw-context';
import { prepareCanvas, useCanvasScale } from '@ui/canvas/canvas-scale';
import { registerCanvasExport } from '@features/node-canvas/export/canvas-export';
import {
  getWordsSectionCanvasHeight,
  WordSection,
  wordDotsLayout,
  wordSections,
  WORDS_BLOCK_GAP,
  WORDS_BLOCK_HEIGHT,
  WORDS_CANVAS_PADDING_X,
  WORDS_CANVAS_PADDING_Y,
} from '@shared/tools/words/node-types/selector-integer-words/word-layout';
import styles from './integer-words-selector.module.scss';

export type { WordSection } from '@shared/tools/words/node-types/selector-integer-words/word-layout';
export { getWordsSectionCanvasHeight } from '@shared/tools/words/node-types/selector-integer-words/word-layout';

export interface WordsSectionColors {
  fillColor: string;
  emptyColor: string;
  fontColor: string;
}

/** Pure drawing function — works with both CanvasRenderingContext2D and SvgContext2D. */
export function drawWordsSection(
  ctx: DrawingContext,
  section: WordSection,
  canvasWidth: number,
  selectedWords: Set<string>,
  colors: WordsSectionColors,
  hoveredWord: { wordSize: number; index: number } | null
): void {
  const { fillColor, emptyColor, fontColor } = colors;

  const totalGaps = (section.blocksPerRow - 1) * WORDS_BLOCK_GAP;
  const availableWidth = canvasWidth - WORDS_CANVAS_PADDING_X * 2 - totalGaps;
  const baseBlockWidth = Math.floor(availableWidth / section.blocksPerRow);
  const extraPixels = availableWidth - baseBlockWidth * section.blocksPerRow;

  for (let i = 0; i < section.count; i++) {
    const row = Math.floor(i / section.blocksPerRow);
    const col = i % section.blocksPerRow;

    const blockWidth = col < extraPixels ? baseBlockWidth + 1 : baseBlockWidth;

    let x = WORDS_CANVAS_PADDING_X;
    for (let c = 0; c < col; c++) {
      const prevWidth = c < extraPixels ? baseBlockWidth + 1 : baseBlockWidth;
      x += prevWidth + WORDS_BLOCK_GAP;
    }

    const y = WORDS_CANVAS_PADDING_Y + row * (WORDS_BLOCK_HEIGHT + WORDS_BLOCK_GAP);

    const wordKey = `${section.wordSize}-${i}`;
    const isSelected = selectedWords.has(wordKey);
    const isHovered = hoveredWord?.wordSize === section.wordSize && hoveredWord?.index === i;

    const radius = Math.min(Math.min(blockWidth, WORDS_BLOCK_HEIGHT) * 0.2, 3);

    ctx.save();

    if (isSelected) {
      ctx.beginPath();
      if (isHovered) {
        ctx.roundRect(
          x + 1,
          y + 1,
          blockWidth - 2,
          WORDS_BLOCK_HEIGHT - 2,
          Math.max(radius - 1, 1)
        );
      } else {
        ctx.roundRect(x, y, blockWidth, WORDS_BLOCK_HEIGHT, radius);
      }
      ctx.fillStyle = fillColor;
      ctx.fill();
    }

    ctx.beginPath();
    ctx.roundRect(x, y, blockWidth, WORDS_BLOCK_HEIGHT, radius);
    ctx.strokeStyle = emptyColor;
    ctx.lineWidth = 1;
    ctx.stroke();

    if (isHovered) {
      ctx.strokeStyle = fillColor;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.restore();

    if (blockWidth >= 12) {
      ctx.fillStyle = isSelected ? '#000' : fontColor;
      const fontSize = blockWidth >= 18 ? 9 : 8;
      ctx.font = `${isSelected ? 'bold ' : ''}${fontSize}px monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const text = `${i + 1}`;
      ctx.fillText(text, x + blockWidth / 2, y + WORDS_BLOCK_HEIGHT / 2);
    }
  }
}

// --- React Component ---

/** An element per selected word, for its output dot to anchor to; keyed `<bits>-<index>` */
export type WordAnchors = ReadonlyMap<string, React.RefObject<HTMLDivElement | null>>;

interface IntegerWordsSelectorProps {
  value: BitInt | null;
  selectedWords: Set<string>;
  onToggleWord: (wordSize: number, index: number) => void;
  maxWidth?: number;
  /**
   * The selected words' anchors, in output order (largest words first, then from the least
   * significant). Each is placed where its word's dot goes: at its block's height, or in an area
   * below the blocks when the word isn't shown
   */
  wordAnchors?: WordAnchors;
  /** Space on the right for the output labels (px) */
  paddingRight?: number;
}

const NO_ANCHORS: WordAnchors = new Map();

/** The words of `wordAnchors` keys (`<bits>-<index>`), in their order */
function anchoredWords(wordAnchors: WordAnchors) {
  return [...wordAnchors.keys()].map(key => {
    const [bits, index] = key.split('-').map(Number);
    return { bits, index };
  });
}

function IntegerWordsSelectorComponent({
  value,
  selectedWords,
  onToggleWord,
  maxWidth = 380,
  wordAnchors = NO_ANCHORS,
  paddingRight,
}: IntegerWordsSelectorProps) {
  const { t } = useTranslation();
  const [hoveredWord, setHoveredWord] = useState<{ wordSize: number; index: number } | null>(null);
  const sectionsRef = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const canvasScale = useCanvasScale();

  const resolution = value?.getResolution();
  const sections = React.useMemo(
    (): WordSection[] => (resolution ? wordSections(resolution) : []),
    [resolution]
  );

  // Where the selected words' dots go (their anchors)
  const dots = React.useMemo(
    () => wordDotsLayout(sections, anchoredWords(wordAnchors)),
    [sections, wordAnchors]
  );

  const drawSectionOnCanvas = useCallback(
    (canvas: HTMLCanvasElement, section: WordSection, _resolution: BitIntResolution) => {
      const canvasWidth = maxWidth;
      const canvasHeight = getWordsSectionCanvasHeight(section);
      const ctx = prepareCanvas(canvas, canvasWidth, canvasHeight, canvasScale);
      if (!ctx) return;

      const rootStyles = getComputedStyle(document.documentElement);
      const colors: WordsSectionColors = {
        fillColor: '#f3b352',
        emptyColor: rootStyles.getPropertyValue('--control-border-color')?.trim() || '#555',
        fontColor: rootStyles.getPropertyValue('--color')?.trim() || '#ddd',
      };

      drawWordsSection(ctx, section, canvasWidth, selectedWords, colors, hoveredWord);
      registerCanvasExport(canvas, svg =>
        drawWordsSection(svg, section, canvasWidth, selectedWords, colors, null)
      );
    },
    [selectedWords, hoveredWord, maxWidth, canvasScale]
  );

  useLayoutEffect(() => {
    if (!value) return;

    const frameId = requestAnimationFrame(() => {
      sections.forEach(section => {
        const canvas = sectionsRef.current.get(section.wordSize);
        if (canvas) {
          drawSectionOnCanvas(canvas, section, value.getResolution());
        }
      });
    });

    return () => cancelAnimationFrame(frameId);
  }, [value, sections, selectedWords, hoveredWord, drawSectionOnCanvas]);

  const handleCanvasClick = useCallback(
    (event: React.MouseEvent<HTMLCanvasElement>, section: WordSection) => {
      if (event.button !== 0) return;

      const canvas = event.currentTarget;
      const rect = canvas.getBoundingClientRect();
      const canvasWidth = canvas.clientWidth;
      const scale = rect.width / canvasWidth;

      const x = (event.clientX - rect.left) / scale;
      const y = (event.clientY - rect.top) / scale;

      const totalWidth = canvasWidth - WORDS_CANVAS_PADDING_X * 2;
      const slotWidth = totalWidth / section.blocksPerRow;

      const col = Math.floor((x - WORDS_CANVAS_PADDING_X) / slotWidth);
      const row = Math.floor((y - WORDS_CANVAS_PADDING_Y) / (WORDS_BLOCK_HEIGHT + WORDS_BLOCK_GAP));

      if (col >= 0 && col < section.blocksPerRow && row >= 0 && row < section.rows) {
        const index = row * section.blocksPerRow + col;
        if (index < section.count) {
          onToggleWord(section.wordSize, index);
        }
      }
    },
    [onToggleWord]
  );

  const handleCanvasMouseMove = useCallback(
    (event: React.MouseEvent<HTMLCanvasElement>, section: WordSection) => {
      const canvas = event.currentTarget;
      const rect = canvas.getBoundingClientRect();
      const canvasWidth = canvas.clientWidth;
      const scale = rect.width / canvasWidth;

      const x = (event.clientX - rect.left) / scale;
      const y = (event.clientY - rect.top) / scale;

      const totalWidth = canvasWidth - WORDS_CANVAS_PADDING_X * 2;
      const slotWidth = totalWidth / section.blocksPerRow;

      const col = Math.floor((x - WORDS_CANVAS_PADDING_X) / slotWidth);
      const row = Math.floor((y - WORDS_CANVAS_PADDING_Y) / (WORDS_BLOCK_HEIGHT + WORDS_BLOCK_GAP));

      if (col >= 0 && col < section.blocksPerRow && row >= 0 && row < section.rows) {
        const index = row * section.blocksPerRow + col;
        if (index < section.count) {
          setHoveredWord({ wordSize: section.wordSize, index });
          return;
        }
      }

      setHoveredWord(null);
    },
    []
  );

  const handleCanvasMouseLeave = useCallback(() => {
    setHoveredWord(null);
  }, []);

  // Anchors of the words that aren't shown, one row each below the blocks (or the empty state)
  const hiddenAnchors = dots.hidden.length > 0 && (
    <div className={styles.hiddenWords} style={{ height: dots.hiddenHeight }}>
      {dots.hidden.map(dot => (
        <div
          key={dot.key}
          ref={wordAnchors.get(dot.key)}
          className={styles.dotAnchor}
          style={{ top: dot.y }}
        />
      ))}
    </div>
  );

  if (!value) {
    return (
      <div style={{ paddingRight }}>
        <div className={styles.emptyState}>
          <span className={styles.emptyText}>{t('tools.words.nodes.integerWords.noInput')}</span>
        </div>
        {hiddenAnchors}
      </div>
    );
  }

  let hoveredWordValue: bigint | null = null;
  let hoveredFontSize = '1.3rem';
  if (hoveredWord && value) {
    try {
      hoveredWordValue = value.getWordOf(hoveredWord.index, hoveredWord.wordSize);

      if (hoveredWordValue !== null) {
        const str = hoveredWordValue.toString();
        const len = str.length;
        const fontSize = Math.max(0.9, Math.min(1.3, 320 / (len * 9.6)));
        hoveredFontSize = `${fontSize}rem`;
      }
    } catch {
      hoveredWordValue = null;
    }
  }

  return (
    <div className={styles.container} style={{ paddingRight }}>
      {/* The hovered word's value: hover state, not exported */}
      <div className={styles.hoveredWordInfo} data-export="skip">
        <span style={{ fontSize: hoveredFontSize }}>
          {hoveredWordValue !== null ? hoveredWordValue.toString() : '\u00a0'}
        </span>
      </div>
      {sections.map(section => {
        const sectionDots = dots.sections.get(section.wordSize);
        return (
          <div key={section.wordSize} className={styles.section}>
            <div className={styles.sectionHeader}>
              <span className={styles.sectionTitle}>{section.wordSize}-bit</span>
            </div>
            <div
              className={styles.canvasBox}
              style={
                sectionDots && {
                  marginTop: sectionDots.marginTop,
                  marginBottom: sectionDots.marginBottom,
                }
              }
            >
              <canvas
                ref={el => {
                  if (el) {
                    sectionsRef.current.set(section.wordSize, el);
                    drawSectionOnCanvas(el, section, value.getResolution());
                  } else {
                    sectionsRef.current.delete(section.wordSize);
                  }
                }}
                className={styles.canvas}
                onMouseDown={e => handleCanvasClick(e, section)}
                onMouseMove={e => handleCanvasMouseMove(e, section)}
                onMouseLeave={handleCanvasMouseLeave}
              />
              {/* Anchors of this section's selected words, at the right edge */}
              {sectionDots?.dots.map(dot => (
                <div
                  key={dot.key}
                  ref={wordAnchors.get(dot.key)}
                  className={styles.dotAnchor}
                  style={{ top: dot.y }}
                />
              ))}
            </div>
          </div>
        );
      })}
      {hiddenAnchors}
    </div>
  );
}

export const IntegerWordsSelector = React.memo(IntegerWordsSelectorComponent);
