/** Where the input twins of a node stand on its top edge, beside the header's title */

/**
 * Where `count` top twins stand on an edge `width` wide: in order, on both sides of the title.
 * With `inset` (the header's buttons at each end) they stand between the buttons and the title
 * when their glyphs fit there, else as without it. Null when the clear spans are too narrow.
 */
export function spreadAroundTitle(
  count: number,
  width: number,
  titleLeft: number,
  titleWidth: number,
  hitWidth: number,
  inset = 0
): number[] | null {
  // A socket's normal glyph; its hover box (`hitWidth`) is half as wide again
  const glyphWidth = (hitWidth * 2) / 3;
  return (
    (inset > 0
      ? spreadBetween(count, width, titleLeft, titleWidth, glyphWidth, hitWidth, inset)
      : null) ?? spreadBetween(count, width, titleLeft, titleWidth, hitWidth, hitWidth, 0)
  );
}

function spreadBetween(
  count: number,
  width: number,
  titleLeft: number,
  titleWidth: number,
  boxWidth: number,
  hitWidth: number,
  inset: number
): number[] | null {
  const gap = 4;
  const leftWidth = clamp(titleLeft - gap - inset, 0, width);
  const rightStart = clamp(titleLeft + titleWidth + gap, 0, width);
  const rightWidth = Math.max(0, width - inset - rightStart);
  // Keep the enlarged hover boxes clear of the title; leave each socket's normal glyph
  // its own space even when neighbouring hover boxes overlap.
  const spacing = (hitWidth * 2) / 3;
  const slots = (span: number) => Math.max(0, 1 + Math.floor((span - boxWidth) / spacing));
  const leftSlots = slots(leftWidth);
  const rightSlots = slots(rightWidth);
  // Give the sockets the full edge when the clear spans cannot fit them in order.
  if (count > leftSlots + rightSlots || (count === 1 && leftSlots === 0)) return null;

  const leftCount =
    count === 1
      ? 1
      : clamp(
          Math.round((count * leftWidth) / (leftWidth + rightWidth)),
          Math.max(0, count - rightSlots),
          Math.min(count, leftSlots)
        );
  const rightCount = count - leftCount;
  const positions = (start: number, span: number, count: number) => {
    const step = count > 1 ? Math.min(span / count, (span - boxWidth) / (count - 1)) : 0;
    return Array.from({ length: count }, (_, i) => start + span / 2 + step * (i - (count - 1) / 2));
  };
  return [
    ...positions(inset, leftWidth, leftCount),
    ...positions(rightStart, rightWidth, rightCount),
  ];
}

export function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}
