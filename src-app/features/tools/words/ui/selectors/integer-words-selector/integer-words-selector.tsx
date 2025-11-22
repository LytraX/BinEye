import React, { useRef, useLayoutEffect, useState, useCallback } from 'react';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import { BitInt } from '@shared/data-access/bitint';
import styles from './integer-words-selector.module.scss';

interface IntegerWordsSelectorProps {
  value: BitInt | null;
  selectedWords: Set<string>; // Format: "wordSize-index" e.g. "32-0", "16-2"
  onToggleWord: (wordSize: number, index: number) => void;
  maxWidth?: number;
}

interface WordSection {
  wordSize: number;
  count: number;
  blocksPerRow: number;
  rows: number;
}

const BLOCK_HEIGHT = 22;
const BLOCK_GAP = 2;
const CANVAS_PADDING_X = 2;
const CANVAS_PADDING_Y = 1;
const MAX_BLOCKS_PER_ROW = 16;

function IntegerWordsSelectorComponent({
  value,
  selectedWords,
  onToggleWord,
  maxWidth = 380,
}: IntegerWordsSelectorProps) {
  const [hoveredWord, setHoveredWord] = useState<{ wordSize: number; index: number } | null>(null);
  const sectionsRef = useRef<Map<number, HTMLCanvasElement>>(new Map());

  // Calculate word sections based on resolution
  const sections = React.useMemo((): WordSection[] => {
    if (!value) return [];

    const resolution = value.getResolution();
    const result: WordSection[] = [];

    // Add the full resolution at the top
    result.push({
      wordSize: resolution,
      count: 1,
      blocksPerRow: 1,
      rows: 1,
    });

    // Generate word sizes from resolution/2 down to 8-bit (or 4-bit for 8-bit input)
    const minWordSize = resolution === 8 ? 4 : 8;
    let currentSize = resolution / 2;
    let iterations = 0;
    const maxIterations = 10; // Safety limit

    while (currentSize >= minWordSize && iterations < maxIterations) {
      iterations++;
      const count = Math.floor(resolution / currentSize);

      // Determine blocks per row: max 16, always power of 2, min 1
      let blocksPerRow = Math.min(count, MAX_BLOCKS_PER_ROW);

      // Round down to nearest power of 2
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

  // Draw a word section on canvas
  const drawSection = useCallback(
    (canvas: HTMLCanvasElement, section: WordSection, _resolution: BitIntResolution) => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Use full maxWidth for canvas
      const canvasWidth = maxWidth;
      const canvasHeight =
        CANVAS_PADDING_Y * 2 + BLOCK_HEIGHT * section.rows + BLOCK_GAP * (section.rows - 1);

      // Calculate available width for blocks (minus padding and gaps)
      const totalGaps = (section.blocksPerRow - 1) * BLOCK_GAP;
      const availableWidth = canvasWidth - CANVAS_PADDING_X * 2 - totalGaps;
      const baseBlockWidth = Math.floor(availableWidth / section.blocksPerRow);
      const extraPixels = availableWidth - baseBlockWidth * section.blocksPerRow;

      // Set canvas size
      canvas.width = canvasWidth * window.devicePixelRatio;
      canvas.height = canvasHeight * window.devicePixelRatio;
      canvas.style.width = `${canvasWidth}px`;
      canvas.style.height = `${canvasHeight}px`;

      ctx.scale(window.devicePixelRatio, window.devicePixelRatio);
      ctx.clearRect(0, 0, canvasWidth, canvasHeight);

      // Get colors from CSS variables
      const rootStyles = getComputedStyle(document.documentElement);
      const fillColor = '#f3b352';
      const emptyColor = rootStyles.getPropertyValue('--control-border-color')?.trim() || '#555';
      const fontColor = rootStyles.getPropertyValue('--color')?.trim() || '#ddd';

      // Draw blocks
      for (let i = 0; i < section.count; i++) {
        const row = Math.floor(i / section.blocksPerRow);
        const col = i % section.blocksPerRow;

        // Distribute extra pixels to first blocks
        const blockWidth = col < extraPixels ? baseBlockWidth + 1 : baseBlockWidth;

        // Calculate x position accounting for variable widths
        let x = CANVAS_PADDING_X;
        for (let c = 0; c < col; c++) {
          const prevWidth = c < extraPixels ? baseBlockWidth + 1 : baseBlockWidth;
          x += prevWidth + BLOCK_GAP;
        }

        const y = CANVAS_PADDING_Y + row * (BLOCK_HEIGHT + BLOCK_GAP);

        const wordKey = `${section.wordSize}-${i}`;
        const isSelected = selectedWords.has(wordKey);
        const isHovered = hoveredWord?.wordSize === section.wordSize && hoveredWord?.index === i;

        // Calculate rounded corner radius
        const radius = Math.min(Math.min(blockWidth, BLOCK_HEIGHT) * 0.2, 3);

        ctx.save();

        // Draw fill (inset by 1px when hovered for gap effect)
        if (isSelected) {
          ctx.beginPath();
          if (isHovered) {
            // Smaller fill to create 1px gap from stroke
            ctx.roundRect(x + 1, y + 1, blockWidth - 2, BLOCK_HEIGHT - 2, Math.max(radius - 1, 1));
          } else {
            ctx.roundRect(x, y, blockWidth, BLOCK_HEIGHT, radius);
          }
          ctx.fillStyle = fillColor;
          ctx.fill();
        }

        // Draw stroke (always at full size)
        ctx.beginPath();
        ctx.roundRect(x, y, blockWidth, BLOCK_HEIGHT, radius);
        ctx.strokeStyle = emptyColor;
        ctx.lineWidth = 1;
        ctx.stroke();

        // Draw hover highlight border
        if (isHovered) {
          ctx.strokeStyle = fillColor;
          ctx.lineWidth = 1;
          ctx.stroke();
        }

        ctx.restore();

        // Draw text if block is wide enough
        if (blockWidth >= 12) {
          ctx.fillStyle = isSelected ? '#000' : fontColor;
          // Adjust font size based on block width
          const fontSize = blockWidth >= 18 ? 9 : 8;
          ctx.font = `${isSelected ? 'bold ' : ''}${fontSize}px monospace`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';

          const text = `${i + 1}`;
          ctx.fillText(text, x + blockWidth / 2, y + BLOCK_HEIGHT / 2);
        }
      }
    },
    [selectedWords, hoveredWord, maxWidth]
  );

  // Redraw all sections when dependencies change
  // Use useLayoutEffect to paint before browser render (reduces flicker)
  useLayoutEffect(() => {
    if (!value) return;

    // Batch canvas updates in a single frame
    const frameId = requestAnimationFrame(() => {
      sections.forEach(section => {
        const canvas = sectionsRef.current.get(section.wordSize);
        if (canvas) {
          drawSection(canvas, section, value.getResolution());
        }
      });
    });

    return () => cancelAnimationFrame(frameId);
  }, [value, sections, selectedWords, hoveredWord, drawSection]);

  // Handle canvas click
  const handleCanvasClick = useCallback(
    (event: React.MouseEvent<HTMLCanvasElement>, section: WordSection) => {
      if (event.button !== 0) return; // Only left click

      const canvas = event.currentTarget;
      const rect = canvas.getBoundingClientRect();
      const canvasWidth = canvas.clientWidth;

      // Calculate scale factor (handles parent zoom/transforms)
      const scale = rect.width / canvasWidth;

      // Convert mouse position from scaled space to unscaled space
      const x = (event.clientX - rect.left) / scale;
      const y = (event.clientY - rect.top) / scale;

      // Smart hit test: divide space evenly including gaps (like bits-mapper)
      // This makes gaps clickable/hoverable as part of the preceding block
      const totalWidth = canvasWidth - CANVAS_PADDING_X * 2;
      const slotWidth = totalWidth / section.blocksPerRow; // Each slot includes block + gap

      const col = Math.floor((x - CANVAS_PADDING_X) / slotWidth);
      const row = Math.floor((y - CANVAS_PADDING_Y) / (BLOCK_HEIGHT + BLOCK_GAP));

      if (col >= 0 && col < section.blocksPerRow && row >= 0 && row < section.rows) {
        const index = row * section.blocksPerRow + col;
        if (index < section.count) {
          onToggleWord(section.wordSize, index);
        }
      }
    },
    [onToggleWord]
  );

  // Handle canvas mouse move for hover effect
  const handleCanvasMouseMove = useCallback(
    (event: React.MouseEvent<HTMLCanvasElement>, section: WordSection) => {
      const canvas = event.currentTarget;
      const rect = canvas.getBoundingClientRect();
      const canvasWidth = canvas.clientWidth;

      // Calculate scale factor (handles parent zoom/transforms)
      const scale = rect.width / canvasWidth;

      // Convert mouse position from scaled space to unscaled space
      const x = (event.clientX - rect.left) / scale;
      const y = (event.clientY - rect.top) / scale;

      // Smart hit test: divide space evenly including gaps (like bits-mapper)
      // This makes gaps clickable/hoverable as part of the preceding block
      const totalWidth = canvasWidth - CANVAS_PADDING_X * 2;
      const slotWidth = totalWidth / section.blocksPerRow; // Each slot includes block + gap

      const col = Math.floor((x - CANVAS_PADDING_X) / slotWidth);
      const row = Math.floor((y - CANVAS_PADDING_Y) / (BLOCK_HEIGHT + BLOCK_GAP));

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

      // Fast adaptive font size based on string length
      if (hoveredWordValue !== null) {
        const str = hoveredWordValue.toString();
        const len = str.length;

        // Fast formula: start at 1.5rem, decrease as length grows
        // Assumes ~340px container width, 16px root font, 0.6 char width ratio
        // fontSize = min(1.5, max(0.9, 320 / (len * 16 * 0.6)))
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
                  drawSection(el, section, value.getResolution());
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
