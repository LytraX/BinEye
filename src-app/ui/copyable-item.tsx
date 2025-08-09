import { MouseEvent, useState } from 'react';
import {
  Typography,
  TypographyProps,
  Link as JoyLink,
  Tooltip,
  IconButton,
  Box,
  BoxProps,
} from '@mui/joy';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import { useTranslation } from 'react-i18next';
import { convertImageToPng } from '@utils/image';

interface CopyableItemProps extends TypographyProps {
  copyLabelLocaleKey?: string;
  copiedLabelLocaleKey?: string;
  text?: string | null;
  copyableData?: string | number | Blob;
  copyable?: boolean; // Show "Copy" button if true
  multiline?: boolean;
  maxCharacters?: number;
  maxWidth?: string; // Allow setting a max width for ellipsis
  href?: string;
  containerProps?: BoxProps;
  onClick?: () => void; // Turns into a Link if present
  onCopyData?: (data: Blob) => Promise<void>;
  onCopyText?: (text: string) => Promise<void>;
}

/**
 * A Typography component that supports:
 * - Copyable text
 * - Ellipsis overflow handling
 * - Link functionality if `onClick` is provided
 */
export function CopyableItem({
  copyLabelLocaleKey = 'copy',
  copiedLabelLocaleKey = 'copied',
  text,
  copyable,
  copyableData,
  multiline,
  maxCharacters,
  maxWidth,
  href,
  containerProps: { sx: containerSx, ...containerProps } = {},
  onClick,
  onCopyData,
  onCopyText,
  ...props
}: CopyableItemProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  if (!text) {
    return null;
  }

  const isLink = Boolean(onClick || href); // If `onClick` is provided, it's a link
  const BaseComponent: React.ElementType = isLink ? JoyLink : Typography;
  const truncatedText =
    maxCharacters && text.length > maxCharacters
      ? text.slice(0, maxCharacters) + '…'
      : text;

  // Handle text copying
  const handleCopy = async (e: MouseEvent<HTMLAnchorElement>) => {
    e.stopPropagation();
    e.preventDefault();

    try {
      if (onCopyData || onCopyText) {
        if (copyableData instanceof Blob) {
          await onCopyData?.(copyableData);
        } else {
          await onCopyText?.(String(copyableData ?? text));
        }
      } else if (
        copyableData instanceof Blob &&
        copyableData.type.startsWith('image/')
      ) {
        const imageBlob =
          copyableData.type !== 'image/png'
            ? await convertImageToPng(copyableData)
            : copyableData;
        const data = [new ClipboardItem({ [imageBlob.type]: imageBlob })];
        await navigator.clipboard.write(data);
      } else {
        await navigator.clipboard.writeText(String(copyableData ?? text));
      }

      setCopied(true);
      setTimeout(() => setCopied(false), 1000); // Reset copied state after 1 sec
    } catch (err) {
      console.error('Failed to copy:', err);
    }
  };

  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        maxWidth: '100%',
        ...containerSx,
      }}
      {...containerProps}
    >
      <BaseComponent
        onClick={onClick}
        href={href}
        target={href ? '_blank' : undefined}
        rel={href ? 'noopener noreferrer' : undefined}
        title={!multiline ? text : undefined}
        sx={{
          display: '-webkit-box',
          maxWidth: maxWidth || '100%',
          overflow: 'hidden',
          cursor: isLink ? 'pointer' : 'inherit',
          ...(multiline
            ? {
                whiteSpace: 'normal',
                wordBreak: 'break-word',
                WebkitBoxOrient: 'vertical',
                WebkitLineClamp: maxCharacters ? 'unset' : 3,
              }
            : {
                display: 'inline-block',
                whiteSpace: 'nowrap',
                textOverflow: 'ellipsis',
              }),
        }}
        {...props}
      >
        {multiline ? truncatedText : text}
      </BaseComponent>

      {/* Copy Button (if enabled) */}
      {copyable && (
        <Tooltip
          title={copied ? t(copiedLabelLocaleKey) : t(copyLabelLocaleKey)}
        >
          <IconButton
            onClick={handleCopy}
            sx={{
              width: '22px',
              height: '22px',
              padding: '2px',
              minHeight: 'auto',
              minWidth: 'auto',
              '& svg': { fontSize: '14px' },
            }}
          >
            <ContentCopyIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      )}
    </Box>
  );
}
