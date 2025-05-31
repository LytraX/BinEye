import { memo } from 'react';

interface MinimapBlockSignatureProps {
  index: number;
  bits: number;
  signed: boolean;
  showBits: boolean;
  showWord: boolean;
  fontSize: number;
  size: 'small' | 'normal';
}

function MinimapBlockSignatureComponent({
  index,
  bits,
  signed,
  showBits,
  showWord,
  fontSize,
  size,
}: MinimapBlockSignatureProps) {
  return (
    <>
      <span>{index + 1}</span>
      {showBits && (
        <span>
          {bits} {signed ? 'S' : 'U'}
        </span>
      )}
      {showWord && (
        <span>
          {index % 2 ? 'HI' : 'LO'}:{bits * 2}
        </span>
      )}
    </>
  );
}

export const MinimapBlockSignature = memo(MinimapBlockSignatureComponent);
