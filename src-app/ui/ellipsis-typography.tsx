import { useState, useRef, useEffect } from 'react';
import Typography, { TypographyProps } from '@mui/joy/Typography';

interface EllipsisTypographyProps extends Omit<TypographyProps, 'children'> {
  text: string;
  cut?: 'left' | 'middle' | 'right';
  ellipsis?: string;
}

export default function EllipsisTypography({
  text,
  cut = 'right',
  ellipsis = '...',
  sx,
  ...typographyProps
}: EllipsisTypographyProps) {
  const [displayText, setDisplayText] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const adjustText = () => {
      if (!containerRef.current || !measureRef.current) return;

      const containerWidth = containerRef.current.clientWidth;
      measureRef.current.innerText = text;
      const textWidth = measureRef.current.clientWidth;

      if (textWidth <= containerWidth) {
        setDisplayText(text);
        return;
      }

      let trimmedText = text;

      for (let i = text.length; i > 0; i--) {
        switch (cut) {
          case 'left':
            trimmedText = `${ellipsis}${text.slice(-i)}`;
            break;
          case 'middle': {
            const half = Math.floor(i / 2);
            trimmedText = `${text.slice(0, half)}${ellipsis}${text.slice(-half)}`;
            break;
          }
          case 'right':
          default:
            trimmedText = `${text.slice(0, i)}${ellipsis}`;
            break;
        }

        measureRef.current.innerText = trimmedText;
        if (measureRef.current.clientWidth <= containerWidth) {
          setDisplayText(trimmedText);
          return;
        }
      }

      setDisplayText(ellipsis); // If nothing fits, just show ellipsis
    };

    const observer = new ResizeObserver(adjustText);
    if (containerRef.current) observer.observe(containerRef.current);
    adjustText();

    return () => observer.disconnect();
  }, [text, cut, ellipsis]);

  return (
    <div
      ref={containerRef}
      style={{
        display: 'flex',
        flex: '1 1 auto',
        minWidth: 0,
        maxWidth: '100%',
        overflow: 'hidden',
      }}
    >
      {displayText && (
        <Typography
          sx={{
            width: '100%',
            overflow: 'hidden',
            whiteSpace: 'nowrap',
            textOverflow: 'clip',
            minWidth: 0,
            ...sx,
          }}
          {...typographyProps}
        >
          {displayText}
        </Typography>
      )}
      <Typography
        ref={measureRef}
        {...typographyProps}
        sx={sx}
        style={{
          position: 'absolute',
          visibility: 'hidden',
          whiteSpace: 'nowrap',
          textOverflow: 'clip',
          display: 'ruby',
          minWidth: 0,
        }}
      />
    </div>
  );
}
