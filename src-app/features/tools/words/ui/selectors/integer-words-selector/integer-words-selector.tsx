import React, { useRef, useLayoutEffect, useState, useCallback } from 'react';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import { BitInt } from '@shared/data-access/bitint';
import type { DrawingContext } from '@utils/graphics/draw-context';
import styles from './integer-words-selector.module.scss';

export interface WordSection {
  wordSize: number;
  count: number;
  blocksPerRow: number;
  rows: number;
}

export const WORDS_BLOCK_HEIGHT = 22;
export const WORDS_BLOCK_GAP = 2;
export const WORDS_CANVAS_PADDING_X = 2;
export const WORDS_CANVAS_PADDING_Y = 1;
const MAX_BLOCKS_PER_ROW = 16;

export interface WordsSectionColors {
  fillColor: string;
  emptyColor: string;
  fontColor: string;
}

export function getWordsSectionCanvasHeight(section: WordSection): number {
  return (
    WORDS_CANVAS_PADDING_Y * 2 +
    WORDS_BLOCK_HEIGHT * section.rows +
    WORDS_BLOCK_GAP * (section.rows - 1)
  );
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

interface IntegerWordsSelectorProps {
  value: BitInt | null;
  selectedWords: Set<string>;
  onToggleWord: (wordSize: number, index: number) => void;
  maxWidth?: number;
}

function IntegerWordsSelectorComponent({
  value,
  selectedWords,
  onToggleWord,
  maxWidth = 380,
}: IntegerWordsSelectorProps) {
  const [hoveredWord, setHoveredWord] = useState<{ wordSize: number; index: number } | null>(null);
  const sectionsRef = useRef<Map<number, HTMLCanvasElement>>(new Map());

  const sections = React.useMemo((): WordSection[] => {
    if (!value) return [];

    const resolution = value.getResolution();
    const result: WordSection[] = [];

    result.push({
      wordSize: resolution,
      count: 1,
      blocksPerRow: 1,
      rows: 1,
    });

    const minWordSize = resolution === 8 ? 4 : 8;
    let currentSize = resolution / 2;
    let iterations = 0;
    const maxIterations = 10;

    while (currentSize >= minWordSize && iterations < maxIterations) {
      iterations++;
      const count = Math.floor(resolution / currentSize);

      let blocksPerRow = Math.min(count, MAX_BLOCKS_PER_ROW);

      if (blocksPerRow > 1) {
        blocksPerRow = Math.pow(2, Math.floor(Math.log2(blocksPerRow)));
      }

      const rows = Math.ceil(count / blocksPerRow);

      result.push({
        wordSize: currentSize,
        count,
        blocksPerRow,
        rows,
      });

      currentSize = currentSize / 2;
    }

    return result;
  }, [value]);

  const drawSectionOnCanvas = useCallback(
    (canvas: HTMLCanvasElement, section: WordSection, _resolution: BitIntResolution) => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const canvasWidth = maxWidth;
      const canvasHeight = getWordsSectionCanvasHeight(section);

      canvas.width = canvasWidth * window.devicePixelRatio;
      canvas.height = canvasHeight * window.devicePixelRatio;
      canvas.style.width = `${canvasWidth}px`;
      canvas.style.height = `${canvasHeight}px`;

      ctx.scale(window.devicePixelRatio, window.devicePixelRatio);
      ctx.clearRect(0, 0, canvasWidth, canvasHeight);

      const rootStyles = getComputedStyle(document.documentElement);
      const colors: WordsSectionColors = {
        fillColor: '#f3b352',
        emptyColor: rootStyles.getPropertyValue('--control-border-color')?.trim() || '#555',
        fontColor: rootStyles.getPropertyValue('--color')?.trim() || '#ddd',
      };

      drawWordsSection(ctx, section, canvasWidth, selectedWords, colors, hoveredWord);
    },
    [selectedWords, hoveredWord, maxWidth]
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

  if (!value) {
    return (
      <div className={styles.emptyState}>
        <span className={styles.emptyText}>No input connected</span>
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
    <div className={styles.container}>
      <div className={styles.hoveredWordInfo}>
        <span style={{ fontSize: hoveredFontSize }}>
          {hoveredWordValue !== null ? hoveredWordValue.toString() : '\u00a0'}
        </span>
      </div>
      {sections.map(section => {
        return (
          <div key={section.wordSize} className={styles.section}>
            <div className={styles.sectionHeader}>
              <span className={styles.sectionTitle}>{section.wordSize}-bit</span>
            </div>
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
          </div>
        );
      })}
    </div>
  );
}

export const IntegerWordsSelector = React.memo(IntegerWordsSelectorComponent);
